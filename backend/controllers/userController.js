const bcrypt = require('bcryptjs');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery } = require('../utils/helpers');
const roles = require('../services/roles');
const jobRoles = require('../services/jobRoles');
const kpiAssignments = require('../services/kpi/assignments');

// @desc    Get all users
// @route   GET /api/users
// @access  Private/Admin
exports.getUsers = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const filter = {};

  if (req.query.role) filter.role = req.query.role;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';
  if (req.query.availability) filter.availability = req.query.availability;

  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, [
      'firstName', 'lastName', 'email'
    ]);
    Object.assign(filter, searchQuery);
  }

  // Skills filter
  if (req.query.skills) {
    filter.skills = { $in: req.query.skills.split(',') };
  }

  const sort = buildSort(req.query.sort, req.query.order);

  const [users, total] = await Promise.all([
    User.find(filter)
      .select('-password')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    User.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(users, total, page, limit)
  });
});

// @desc    Get single user
// @route   GET /api/users/:id
// @access  Private
exports.getUser = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.params.id).select('-password');

  if (!user) {
    return next(new AppError('User not found', 404));
  }

  res.status(200).json({
    success: true,
    data: user
  });
});

// @desc    Create user
// @route   POST /api/users
// @access  Private/Admin
exports.createUser = asyncHandler(async (req, res, next) => {
  const payload = { ...req.body };
  // Permissions the admin set in the create form are saved as-is. Role defaults are
  // only a fallback when none were sent. Editing permissions is otherwise
  // superadmin-only (see admin routes), so a non-superadmin creator can't use this
  // endpoint to grant a custom set — they always get the role defaults.
  if (payload.role) await roles.assertRoleExists(payload.role);
  const canSetPermissions = req.user.role === 'superadmin' && Array.isArray(payload.permissions);
  if (!canSetPermissions && payload.role && payload.role !== 'superadmin') {
    payload.permissions = await roles.defaultPermissionsFor(payload.role);
  } else if (canSetPermissions) {
    payload.permissions = [...new Set(payload.permissions)];
  }
  if (payload.jobRole === '') payload.jobRole = null;
  if (payload.jobRole) await jobRoles.assertJobRoleExists(payload.jobRole);
  const user = await User.create(payload);
  await kpiAssignments.safeSyncUser(user); // role KPIs for the new person (failures are logged, never fatal)

  res.status(201).json({
    success: true,
    data: {
      _id: user._id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      role: user.role
    }
  });
});

// @desc    Update user
// @route   PUT /api/users/:id
// @access  Private/Admin
exports.updateUser = asyncHandler(async (req, res, next) => {
  let user = await User.findById(req.params.id);

  if (!user) {
    return next(new AppError('User not found', 404));
  }

  // role and permissions must never be settable through this general endpoint —
  // that's what updateUserRole / resetUserPermissions are for, deliberately kept
  // superadminOnly. Belt-and-suspenders on top of the Joi schema already dropping
  // these fields.
  delete req.body.role;
  delete req.body.permissions;

  // Admin password reset: hash if a new one was provided, drop the field if blank.
  // findByIdAndUpdate doesn't fire the pre-save hook, so we hash explicitly here.
  if (req.body.password) {
    req.body.password = await bcrypt.hash(req.body.password, 10);
  } else {
    delete req.body.password;
  }

  if (req.body.jobRole === '') req.body.jobRole = null;
  if (req.body.jobRole) await jobRoles.assertJobRoleExists(req.body.jobRole);
  const before = { jobRole: user.jobRole || null, isActive: user.isActive, workMode: user.workMode || 'office' };

  user = await User.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  }).select('-password');

  // Work mode decides whether a person's check-ins are compared with the office location, so a change is always recorded
  if (user.workMode !== before.workMode) {
    await AuditLog.log({ user: req.user._id, action: 'update', entity: 'user', entityId: user._id, description: `Changed work mode from ${before.workMode} to ${user.workMode}`, ipAddress: req.ip });
  }

  // Job role or active state changed: re-sync that person's role KPIs
  if ((user.jobRole || null) !== before.jobRole || user.isActive !== before.isActive) {
    await kpiAssignments.safeSyncUser(user);
  }

  res.status(200).json({
    success: true,
    data: user
  });
});

// @desc    Delete user (soft delete)
// @route   DELETE /api/users/:id
// @access  Private/Admin
exports.deleteUser = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.params.id);

  if (!user) {
    return next(new AppError('User not found', 404));
  }

  // Can't delete yourself
  if (user._id.toString() === req.user._id.toString()) {
    return next(new AppError('You cannot delete your own account', 400));
  }

  // Can't delete another superadmin
  if (user.role === 'superadmin') {
    return next(new AppError('Cannot delete a superadmin account', 403));
  }

  // The user is hard-deleted, so end their KPI assignments first (their results are kept)
  try { await kpiAssignments.endUserAssignments(user._id); } catch (err) { console.error('[kpi] endUserAssignments failed:', err.message); }
  await User.findByIdAndDelete(req.params.id);

  res.status(200).json({
    success: true,
    message: 'User deleted successfully'
  });
});

// @desc    Get user availability calendar
// @route   GET /api/users/:id/availability
// @access  Private
exports.getUserAvailability = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.params.id);

  if (!user) {
    return next(new AppError('User not found', 404));
  }

  res.status(200).json({
    success: true,
    data: {
      user: {
        _id: user._id,
        fullName: user.fullName,
        availability: user.availability
      },
    }
  });
});

// @desc    Update user availability
// @route   PUT /api/users/:id/availability
// @access  Private
exports.updateAvailability = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.params.id);

  if (!user) {
    return next(new AppError('User not found', 404));
  }

  // Check if user is updating their own availability or is admin
  if (user._id.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
    return next(new AppError('Not authorized to update this user\'s availability', 403));
  }

  user.availability = req.body.availability;
  await user.save();

  res.status(200).json({
    success: true,
    data: user
  });
});

// @desc    Get team members by role
// @route   GET /api/users/by-role/:role
// @access  Private
exports.getUsersByRole = asyncHandler(async (req, res, next) => {
  const users = await User.find({
    role: req.params.role,
    isActive: true
  })
    .select('firstName lastName email avatar skills availability')
    .sort({ firstName: 1 });

  res.status(200).json({
    success: true,
    data: users
  });
});

// @desc    Get a minimal, searchable user list for tagging/assignment pickers
//        (e.g. Card assignees). Deliberately NOT gated behind users.view —
//        any authenticated user needs to be able to search colleagues to
//        tag them, and non-admin roles have no permissions array by
//        default in this app.
// @route   GET /api/users/assignable
// @access  Private (any authenticated user)
exports.getAssignableUsers = asyncHandler(async (req, res, next) => {
  const filter = { isActive: true };

  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, ['firstName', 'lastName', 'email']);
    Object.assign(filter, searchQuery);
  }

  const users = await User.find(filter)
    .select('firstName lastName email avatar role jobRole')
    .sort({ firstName: 1 })
    .limit(50);

  res.status(200).json({
    success: true,
    data: users
  });
});

// @desc    Get user statistics
// @route   GET /api/users/stats
// @access  Private/Admin
exports.getUserStats = asyncHandler(async (req, res, next) => {
  const stats = await User.aggregate([
    {
      $group: {
        _id: '$role',
        count: { $sum: 1 },
        active: { $sum: { $cond: ['$isActive', 1, 0] } }
      }
    }
  ]);

  const availabilityStats = await User.aggregate([
    { $match: { isActive: true } },
    {
      $group: {
        _id: '$availability',
        count: { $sum: 1 }
      }
    }
  ]);

  res.status(200).json({
    success: true,
    data: {
      byRole: stats,
      byAvailability: availabilityStats
    }
  });
});

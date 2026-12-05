const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const kpiAssignments = require('../services/kpi/assignments');
const roles = require('../services/roles');
const jobRoles = require('../services/jobRoles');

// @desc    Register user
// @route   POST /api/auth/register
// @access  Private/Admin
exports.register = asyncHandler(async (req, res, next) => {
  const { firstName, lastName, email, password, role, phone, skills } = req.body;
  const jobRole = req.body.jobRole || null;
  if (role) await roles.assertRoleExists(role);
  if (jobRole) await jobRoles.assertJobRoleExists(jobRole);

  // Check if user exists
  const existingUser = await User.findOne({ email });
  if (existingUser) {
    return next(new AppError('User already exists with this email', 400));
  }

  const user = await User.create({
    firstName,
    lastName,
    email,
    password,
    role,
    phone,
    skills,
    jobRole
  });
  await kpiAssignments.safeSyncUser(user);

  // Log action
  await AuditLog.log({
    user: req.user?._id,
    action: 'create',
    entity: 'user',
    entityId: user._id,
    description: `Created user: ${user.fullName}`,
    ipAddress: req.ip,
    userAgent: req.get('User-Agent')
  });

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

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
exports.login = asyncHandler(async (req, res, next) => {
  const { email, password } = req.body;

  // Check for user
  const user = await User.findOne({ email }).select('+password');

  if (!user) {
    await AuditLog.log({
      action: 'failed_login',
      entity: 'auth',
      description: `Failed login attempt for email: ${email}`,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });
    return next(new AppError('Invalid credentials', 401));
  }

  // Check if user is active
  if (!user.isActive) {
    return next(new AppError('Your account has been deactivated', 401));
  }

  // Check if password matches
  const isMatch = await user.matchPassword(password);
  if (!isMatch) {
    await AuditLog.log({
      user: user._id,
      action: 'failed_login',
      entity: 'auth',
      entityId: user._id,
      description: `Failed login attempt`,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });
    return next(new AppError('Invalid credentials', 401));
  }

  // Update last login
  user.lastLogin = new Date();
  await user.save({ validateBeforeSave: false });

  // Log successful login
  await AuditLog.log({
    user: user._id,
    action: 'login',
    entity: 'auth',
    entityId: user._id,
    description: 'User logged in',
    ipAddress: req.ip,
    userAgent: req.get('User-Agent')
  });

  await sendTokenResponse(user, 200, res);
});

// @desc    Get current logged in user
// @route   GET /api/auth/me
// @access  Private
exports.getMe = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.user.id);

  res.status(200).json({
    success: true,
    data: { ...user.toJSON(), roleName: await roles.roleNameFor(user.role) }
  });
});

// @desc    Update user details
// @route   PUT /api/auth/updatedetails
// @access  Private
exports.updateDetails = asyncHandler(async (req, res, next) => {
  const fieldsToUpdate = {
    firstName: req.body.firstName,
    lastName: req.body.lastName,
    email: req.body.email,
    phone: req.body.phone
  };

  // Remove undefined fields
  Object.keys(fieldsToUpdate).forEach(key =>
    fieldsToUpdate[key] === undefined && delete fieldsToUpdate[key]
  );

  const user = await User.findByIdAndUpdate(req.user.id, fieldsToUpdate, {
    new: true,
    runValidators: true
  });

  res.status(200).json({
    success: true,
    data: user
  });
});

// @desc    Update the signed-in person's own email preferences
// @route   PUT /api/auth/preferences
// @access  Private (only ever changes the caller's own record)
exports.updatePreferences = asyncHandler(async (req, res) => {
  const user = await User.findByIdAndUpdate(
    req.user.id,
    { kpiReminderEmails: req.body.kpiReminderEmails },
    { new: true, runValidators: true }
  );
  res.status(200).json({ success: true, data: user });
});

// @desc    Update password
// @route   PUT /api/auth/updatepassword
// @access  Private
exports.updatePassword = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.user.id).select('+password');

  // Check current password
  if (!(await user.matchPassword(req.body.currentPassword))) {
    return next(new AppError('Current password is incorrect', 401));
  }

  user.password = req.body.newPassword;
  await user.save();

  await AuditLog.log({
    user: user._id,
    action: 'update',
    entity: 'auth',
    entityId: user._id,
    description: 'Password updated',
    ipAddress: req.ip,
    userAgent: req.get('User-Agent')
  });

  await sendTokenResponse(user, 200, res);
});

// @desc    Logout user
// @route   POST /api/auth/logout
// @access  Private
exports.logout = asyncHandler(async (req, res, next) => {
  await AuditLog.log({
    user: req.user._id,
    action: 'logout',
    entity: 'auth',
    entityId: req.user._id,
    description: 'User logged out',
    ipAddress: req.ip,
    userAgent: req.get('User-Agent')
  });

  res.status(200).json({
    success: true,
    message: 'Logged out successfully'
  });
});

// Helper to get token, create cookie and send response.
// Returns the full user document (permissions included) — safe to do because
// the schema's toJSON transform strips password/reset-token fields on
// serialization regardless of how the document was queried.
const sendTokenResponse = async (user, statusCode, res) => {
  const token = user.getSignedJwtToken();

  res.status(statusCode).json({
    success: true,
    token,
    data: { ...user.toJSON(), roleName: await roles.roleNameFor(user.role) }
  });
};

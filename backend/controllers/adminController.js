const User = require('../models/User');
const Service = require('../models/Service');
const EmailTemplate = require('../models/EmailTemplate');
const Settings = require('../models/Settings');
const AuditLog = require('../models/AuditLog');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort } = require('../utils/helpers');
const roles = require('../services/roles');
const kpiAssignments = require('../services/kpi/assignments');

// ==================== USER MANAGEMENT ====================

// @desc    Get all users (admin view)
// @route   GET /api/admin/users
// @access  Private/Admin
exports.getUsers = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';

  const [users, total] = await Promise.all([
    User.find(filter)
      .select('-password')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    User.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(users, total, page, limit)
  });
});

// @desc    Update user role
// @route   PUT /api/admin/users/:id/role
// @access  Private/Admin
exports.updateUserRole = asyncHandler(async (req, res, next) => {
  const existing = await User.findById(req.params.id).select('role');

  if (!existing) {
    return next(new AppError('User not found', 404));
  }

  if (existing.role === req.body.role) {
    const unchanged = await User.findById(req.params.id).select('-password');
    return res.status(200).json({ success: true, data: unchanged });
  }

  await roles.assertRoleExists(req.body.role);
  if (existing.role === 'superadmin') await roles.assertNotLastSuperadmin(existing._id);

  const update = { role: req.body.role };
  if (req.body.role !== 'superadmin') {
    update.permissions = await roles.defaultPermissionsFor(req.body.role);
  }

  const user = await User.findByIdAndUpdate(req.params.id, update, {
    new: true,
    runValidators: true,
    context: 'query'
  }).select('-password');

  if (!user) {
    return next(new AppError('User not found', 404));
  }

  await AuditLog.log({
    user: req.user._id,
    action: 'update',
    entity: 'user',
    entityId: user._id,
    description: `Changed user role to ${req.body.role}`,
    ipAddress: req.ip
  });

  res.status(200).json({ success: true, data: user });
});

// @desc    Reset a user's permissions to their Access Level's defaults
// @route   PUT /api/admin/users/:id/reset-permissions
// @access  Private/Superadmin
exports.resetUserPermissions = asyncHandler(async (req, res, next) => {
  const existing = await User.findById(req.params.id).select('role');

  if (!existing) {
    return next(new AppError('User not found', 404));
  }

  if (existing.role === 'superadmin') {
    return next(new AppError('Superadmin permissions cannot be reset — full access is inherent to that Access Level', 400));
  }

  const user = await User.findByIdAndUpdate(
    req.params.id,
    { permissions: await roles.defaultPermissionsFor(existing.role) },
    { new: true, runValidators: true, context: 'query' }
  ).select('-password');

  await AuditLog.log({
    user: req.user._id,
    action: 'update',
    entity: 'user',
    entityId: user._id,
    description: `Reset permissions to ${existing.role} Access Level defaults`,
    ipAddress: req.ip
  });

  res.status(200).json({ success: true, data: user });
});

// @desc    Set a user's explicit permission set
// @route   PUT /api/admin/users/:id/permissions
// @access  Private/Superadmin
exports.updateUserPermissions = asyncHandler(async (req, res, next) => {
  const existing = await User.findById(req.params.id).select('role');
  if (!existing) {
    return next(new AppError('User not found', 404));
  }

  // Superadmin permissions are inherent (checkPermission bypasses for them);
  // storing an explicit list is meaningless and could imply a false ceiling.
  if (existing.role === 'superadmin') {
    return next(new AppError('Superadmin has full access inherently — permissions cannot be set explicitly', 400));
  }

  const user = await User.findByIdAndUpdate(
    req.params.id,
    { permissions: req.body.permissions },
    { new: true, runValidators: true, context: 'query' }
  ).select('-password');

  await AuditLog.log({
    user: req.user._id,
    action: 'update',
    entity: 'user',
    entityId: user._id,
    description: `Updated permissions (${req.body.permissions.length} granted)`,
    ipAddress: req.ip
  });

  res.status(200).json({ success: true, data: user });
});

// @desc    Activate/Deactivate user
// @route   PUT /api/admin/users/:id/status
// @access  Private/Admin
exports.updateUserStatus = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.params.id);

  if (!user) {
    return next(new AppError('User not found', 404));
  }

  if (user._id.toString() === req.user._id.toString()) {
    return next(new AppError('Cannot change your own status', 400));
  }

  user.isActive = req.body.isActive;
  await user.save();
  await kpiAssignments.safeSyncUser(user); // deactivating ends their KPIs, reactivating restores their role KPIs

  await AuditLog.log({
    user: req.user._id,
    action: 'update',
    entity: 'user',
    entityId: user._id,
    description: `User ${req.body.isActive ? 'activated' : 'deactivated'}`,
    ipAddress: req.ip
  });

  res.status(200).json({
    success: true,
    data: user
  });
});

// ==================== EMAIL TEMPLATES ====================

// @desc    Get all email templates
// @route   GET /api/admin/email-templates
// @access  Private/Admin
exports.getEmailTemplates = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const filter = {};
  if (req.query.category) filter.category = req.query.category;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';

  const [templates, total] = await Promise.all([
    EmailTemplate.find(filter)
      .populate('createdBy', 'firstName lastName')
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit),
    EmailTemplate.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(templates, total, page, limit)
  });
});

// @desc    Get single email template
// @route   GET /api/admin/email-templates/:id
// @access  Private/Admin
exports.getEmailTemplate = asyncHandler(async (req, res, next) => {
  const template = await EmailTemplate.findById(req.params.id)
    .populate('createdBy', 'firstName lastName')
    .populate('updatedBy', 'firstName lastName');

  if (!template) {
    return next(new AppError('Email template not found', 404));
  }

  res.status(200).json({
    success: true,
    data: template
  });
});

// @desc    Create email template
// @route   POST /api/admin/email-templates
// @access  Private/Admin
exports.createEmailTemplate = asyncHandler(async (req, res, next) => {
  const template = await EmailTemplate.create({
    ...req.body,
    createdBy: req.user._id
  });

  res.status(201).json({
    success: true,
    data: template
  });
});

// @desc    Update email template
// @route   PUT /api/admin/email-templates/:id
// @access  Private/Admin
exports.updateEmailTemplate = asyncHandler(async (req, res, next) => {
  let template = await EmailTemplate.findById(req.params.id);

  if (!template) {
    return next(new AppError('Email template not found', 404));
  }

  if (template.isSystem && !req.user.role === 'admin') {
    return next(new AppError('System templates can only be modified by admins', 403));
  }

  template = await EmailTemplate.findByIdAndUpdate(
    req.params.id,
    { ...req.body, updatedBy: req.user._id },
    { new: true, runValidators: true }
  );

  res.status(200).json({
    success: true,
    data: template
  });
});

// @desc    Delete email template
// @route   DELETE /api/admin/email-templates/:id
// @access  Private/Admin
exports.deleteEmailTemplate = asyncHandler(async (req, res, next) => {
  const template = await EmailTemplate.findById(req.params.id);

  if (!template) {
    return next(new AppError('Email template not found', 404));
  }

  if (template.isSystem) {
    return next(new AppError('System templates cannot be deleted', 400));
  }

  await template.deleteOne();

  res.status(200).json({
    success: true,
    message: 'Email template deleted successfully'
  });
});

// ==================== SETTINGS ====================

// @desc    Get all settings
// @route   GET /api/admin/settings
// @access  Private/Admin
exports.getSettings = asyncHandler(async (req, res, next) => {
  const { category } = req.query;

  let settings;
  if (category) {
    settings = await Settings.getByCategory(category);
  } else {
    const allSettings = await Settings.find({});
    settings = {};
    allSettings.forEach(s => {
      settings[s.key] = {
        value: s.value,
        category: s.category,
        description: s.description
      };
    });
  }

  res.status(200).json({
    success: true,
    data: settings
  });
});

// @desc    Update settings
// @route   PUT /api/admin/settings
// @access  Private/Admin
exports.updateSettings = asyncHandler(async (req, res, next) => {
  const updates = req.body;

  // Who receives the CEO's daily lead summary: superadmin only, and it must be a real email address
  if ('ceo_summary_recipient' in updates) {
    if (req.user.role !== 'superadmin') {
      return next(new AppError('Only a superadmin can change who receives the daily lead summary', 403));
    }
    const value = String(updates.ceo_summary_recipient || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
      return next(new AppError('Enter a valid email address for the daily lead summary', 400));
    }
    updates.ceo_summary_recipient = value;
  }

  for (const key of Object.keys(updates)) {
    if (key === 'ceo_summary_recipient') {
      await Settings.findOneAndUpdate(
        { key },
        { value: updates[key], category: 'notifications', description: 'Email address that receives the daily lead summary at about 9:00 AM IST', updatedBy: req.user._id },
        { upsert: true, new: true }
      );
      continue;
    }
    await Settings.setValue(key, updates[key], req.user._id);
  }

  await AuditLog.log({
    user: req.user._id,
    action: 'update',
    entity: 'settings',
    description: `Updated settings: ${Object.keys(updates).join(', ')}`,
    ipAddress: req.ip
  });

  res.status(200).json({
    success: true,
    message: 'Settings updated successfully'
  });
});

// @desc    Get public settings (for frontend)
// @route   GET /api/settings/public
// @access  Public
exports.getPublicSettings = asyncHandler(async (req, res, next) => {
  const settings = await Settings.getPublicSettings();

  res.status(200).json({
    success: true,
    data: settings
  });
});

// ==================== AUDIT LOGS ====================

// @desc    Get audit logs
// @route   GET /api/admin/audit-logs
// @access  Private/Admin
exports.getAuditLogs = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 50;
  const skip = (page - 1) * limit;

  const filter = {};

  if (req.query.user) filter.user = req.query.user;
  if (req.query.action) filter.action = req.query.action;
  if (req.query.entity) filter.entity = req.query.entity;

  // Date range
  if (req.query.startDate || req.query.endDate) {
    filter.createdAt = {};
    if (req.query.startDate) filter.createdAt.$gte = new Date(req.query.startDate);
    if (req.query.endDate) filter.createdAt.$lte = new Date(req.query.endDate);
  }

  const sort = buildSort(req.query.sort || 'createdAt', req.query.order || 'desc');

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .populate('user', 'firstName lastName email')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    AuditLog.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(logs, total, page, limit)
  });
});

// @desc    Get audit log details
// @route   GET /api/admin/audit-logs/:id
// @access  Private/Admin
exports.getAuditLogDetails = asyncHandler(async (req, res, next) => {
  const log = await AuditLog.findById(req.params.id)
    .populate('user', 'firstName lastName email');

  if (!log) {
    return next(new AppError('Audit log not found', 404));
  }

  res.status(200).json({
    success: true,
    data: log
  });
});

// ==================== SYSTEM STATS ====================

// @desc    Get system statistics
// @route   GET /api/admin/stats
// @access  Private/Admin
exports.getSystemStats = asyncHandler(async (req, res, next) => {
  const { BILLING_ENABLED } = require('../utils/featureFlags');
  const [
    userStats,
    leadStats,
    clientStats,
    boardStats,
    openCards,
    invoiceStats
  ] = await Promise.all([
    User.aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: { $sum: { $cond: ['$isActive', 1, 0] } },
          admins: { $sum: { $cond: [{ $eq: ['$role', 'admin'] }, 1, 0] } }
        }
      }
    ]),
    require('../models/Lead').aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: { $sum: { $cond: ['$isActive', 1, 0] } }
        }
      }
    ]),
    require('../models/Client').aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } }
        }
      }
    ]),
    require('../models/Board').aggregate([
      { $group: { _id: null, total: { $sum: 1 }, active: { $sum: { $cond: [{ $eq: ['$archivedAt', null] }, 1, 0] } } } }
    ]),
    require('../models/Card').countDocuments({ doneAt: null, archivedAt: null }),
    BILLING_ENABLED
      ? require('../models/Invoice').aggregate([
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              totalAmount: { $sum: '$totalAmount' },
              paidAmount: { $sum: '$paidAmount' }
            }
          }
        ])
      : Promise.resolve([])
  ]);

  res.status(200).json({
    success: true,
    data: {
      users: userStats[0] || { total: 0, active: 0, admins: 0 },
      leads: leadStats[0] || { total: 0, active: 0 },
      clients: clientStats[0] || { total: 0, active: 0 },
      boards: boardStats[0] || { total: 0, active: 0 },
      cards: { open: openCards },
      invoices: invoiceStats[0] || { total: 0, totalAmount: 0, paidAmount: 0 }
    }
  });
});

// @desc    Initialize default settings
// @route   POST /api/admin/init-settings
// @access  Private/Admin
exports.initializeSettings = asyncHandler(async (req, res, next) => {
  const defaultSettings = [
    { key: 'company_name', value: 'Flare Technologies', category: 'general', isPublic: true },
    { key: 'company_tagline', value: 'IT Services Excellence', category: 'general', isPublic: true },
    { key: 'primary_color', value: '#0a1f3f', category: 'branding', isPublic: true },
    { key: 'accent_color', value: '#edbc5c', category: 'branding', isPublic: true },
    { key: 'default_currency', value: 'USD', category: 'general', isPublic: true },
    { key: 'exchange_rate', value: 89.62, category: 'general', isPublic: true, description: 'USD to INR exchange rate' },
    { key: 'date_format', value: 'MM/DD/YYYY', category: 'general', isPublic: true },
    // quote / invoice settings are only created when billing is enabled
    ...(require('../utils/featureFlags').BILLING_ENABLED ? [
      { key: 'quote_validity_days', value: 30, category: 'quote' },
      { key: 'invoice_payment_terms', value: 30, category: 'invoice' },
      { key: 'tax_rate', value: 0, category: 'invoice', isPublic: true },
    ] : []),
    { key: 'enable_notifications', value: true, category: 'notifications' },
    { key: 'ceo_summary_recipient', value: 'ceo@flaretechnologies.in', category: 'notifications', description: 'Email address that receives the daily lead summary at about 9:00 AM IST' },
    { key: 'expense_notification_recipient', value: 'ceo@flaretechnologies.in', category: 'notifications', description: 'Email address that receives new-expense notifications' }
  ];

  for (const setting of defaultSettings) {
    const existing = await Settings.findOne({ key: setting.key });
    if (!existing) {
      await Settings.create({
        ...setting,
        updatedBy: req.user._id
      });
    }
  }

  res.status(200).json({
    success: true,
    message: 'Default settings initialized'
  });
});

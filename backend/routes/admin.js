const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getUsers,
  updateUserRole,
  updateUserStatus,
  resetUserPermissions,
  updateUserPermissions,
  getEmailTemplates,
  getEmailTemplate,
  createEmailTemplate,
  updateEmailTemplate,
  deleteEmailTemplate,
  getSettings,
  updateSettings,
  getPublicSettings,
  getAuditLogs,
  getAuditLogDetails,
  getSystemStats,
  initializeSettings
} = require('../controllers/adminController');

// Public settings route
router.get('/settings/public', getPublicSettings);

// Protected admin routes
router.use(protect);

// User management (superadmin only for role/status changes)
router.get('/users', checkPermission('users.view'), getUsers);
router.put('/users/:id/role', superadminOnly, updateUserRole);
router.put('/users/:id/reset-permissions', superadminOnly, resetUserPermissions);
router.put('/users/:id/permissions', superadminOnly, validate(schemas.updateUserPermissions), updateUserPermissions);
router.put('/users/:id/status', checkPermission('users.edit'), updateUserStatus);

// Email templates (settings-adjacent config — not listed in Section 3; mapped to settings.*)
router.route('/email-templates')
  .get(checkPermission('settings.view'), getEmailTemplates)
  .post(checkPermission('settings.manage'), validate(schemas.createEmailTemplate), createEmailTemplate);

router.route('/email-templates/:id')
  .get(checkPermission('settings.view'), getEmailTemplate)
  .put(checkPermission('settings.manage'), updateEmailTemplate)
  .delete(checkPermission('settings.manage'), deleteEmailTemplate);

// Settings
router.route('/settings')
  .get(checkPermission('settings.view'), getSettings)
  .put(checkPermission('settings.manage'), updateSettings);

router.post('/init-settings', checkPermission('settings.manage'), initializeSettings);

// Audit logs
router.get('/audit-logs', checkPermission('settings.view'), getAuditLogs);
router.get('/audit-logs/:id', checkPermission('settings.view'), getAuditLogDetails);

// System stats
router.get('/stats', checkPermission('settings.view'), getSystemStats);

module.exports = router;

const express = require('express');
const router = express.Router();
const { protect, authorize, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getUsers,
  updateUserRole,
  updateUserStatus,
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
router.use(authorize('superadmin', 'admin'));

// User management (superadmin only for role/status changes)
router.get('/users', getUsers);
router.put('/users/:id/role', superadminOnly, updateUserRole);
router.put('/users/:id/status', superadminOnly, updateUserStatus);

// Email templates
router.route('/email-templates')
  .get(getEmailTemplates)
  .post(validate(schemas.createEmailTemplate), createEmailTemplate);

router.route('/email-templates/:id')
  .get(getEmailTemplate)
  .put(updateEmailTemplate)
  .delete(deleteEmailTemplate);

// Settings
router.route('/settings')
  .get(getSettings)
  .put(updateSettings);

router.post('/init-settings', initializeSettings);

// Audit logs
router.get('/audit-logs', getAuditLogs);
router.get('/audit-logs/:id', getAuditLogDetails);

// System stats
router.get('/stats', getSystemStats);

module.exports = router;

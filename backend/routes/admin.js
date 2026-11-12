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
const roleController = require('../controllers/roleController');
const roleValidators = require('../validators/roles');
const jobRoleController = require('../controllers/jobRoleController');
const jobRoleValidators = require('../validators/jobRoles');

// Public settings route
router.get('/settings/public', getPublicSettings);

// Protected admin routes
router.use(protect);

// Roles (access levels). Listing feeds the role pickers; changing role definitions is superadmin only, like every
// other change to who may do what.
router.get('/roles', checkPermission('users.view', 'users.create', 'users.edit'), roleController.listRoles);
router.post('/roles', superadminOnly, validate(roleValidators.createRole), roleController.createRole);
router.put('/roles/:key', superadminOnly, validate(roleValidators.updateRole), roleController.updateRole);
router.delete('/roles/:key', superadminOnly, validate(roleValidators.removeRole), roleController.removeRole);

// Job roles (what people do: Project Manager, Designer, ...). Separate from access-level roles above: they carry no
// permissions. Anyone signed in can read the list (the names appear across the app); changing it needs users.edit,
// the same permission that lets someone edit a person's job role.
router.get('/job-roles', jobRoleController.listJobRoles);
router.post('/job-roles', checkPermission('users.edit'), validate(jobRoleValidators.createJobRole), jobRoleController.createJobRole);
router.put('/job-roles/:key', checkPermission('users.edit'), validate(jobRoleValidators.renameJobRole), jobRoleController.renameJobRole);
router.delete('/job-roles/:key', checkPermission('users.edit'), validate(jobRoleValidators.removeJobRole), jobRoleController.removeJobRole);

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
// MCP keys (superadmin only). Issuing returns the key once; only its hash is stored.
const mcpCreds = require('../controllers/mcpCredentialController');
const mcpValidators = require('../validators/mcp');
router.get('/mcp-credentials/activity', superadminOnly, mcpCreds.activity);
router.get('/mcp-credentials', superadminOnly, mcpCreds.list);
router.post('/mcp-credentials', superadminOnly, validate(mcpValidators.issueKey), mcpCreds.issue);
router.post('/mcp-credentials/:id/revoke', superadminOnly, validate(mcpValidators.idParam, 'params'), mcpCreds.revoke);

router.get('/audit-logs', checkPermission('settings.view'), getAuditLogs);
router.get('/audit-logs/:id', checkPermission('settings.view'), getAuditLogDetails);

// System stats
router.get('/stats', checkPermission('settings.view'), getSystemStats);

module.exports = router;

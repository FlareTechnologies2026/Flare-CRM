// Every permission a role or a user can be granted. This is the single list the Role model and its validators use;
// a test checks it stays identical to the enum on User.permissions (models/User.js), which is what the server's
// checkPermission() ultimately enforces.
const PERMISSIONS = [
  'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
  'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
  'credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete',
  'boards.view', 'boards.create', 'boards.edit', 'boards.delete',
  'quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete',
  'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete',
  'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete', 'expenses.manage_all',
  'leaves.view', 'leaves.create', 'leaves.manage', 'leaves.override',
  'attendance.view', 'attendance.mark', 'attendance.manage',
  'reports.view', 'reports.export', 'reports.send',
  'team.view', 'team.manage',
  'settings.view', 'settings.manage',
  'users.view', 'users.create', 'users.edit', 'users.delete',
  'broadcasts.view', 'broadcasts.create', 'broadcasts.edit', 'broadcasts.delete', 'broadcasts.send',
  'calendar.view', 'calendar.create', 'calendar.edit', 'calendar.delete',
  'kpis.view_all', 'kpis.manage', 'kpis.review',
  'agreements.view', 'agreements.create', 'agreements.delete'
];

// Permissions of the removed Projects feature. They are no longer grantable, but some users and roles in the database
// may still hold them, so they are silently dropped whenever such a record is validated or saved (see cleanPermissions
// below, the User and Role models and the permission Joi schemas) instead of blocking the save.
const RETIRED_PERMISSIONS = ['projects.view', 'projects.create', 'projects.edit', 'projects.delete'];

const withoutRetired = (list) => (Array.isArray(list) ? list.filter((p) => !RETIRED_PERMISSIONS.includes(p)) : list);

module.exports = { PERMISSIONS, RETIRED_PERMISSIONS, withoutRetired };

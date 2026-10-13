// Every permission a role or a user can be granted. This is the single list the Role model and its validators use;
// a test checks it stays identical to the enum on User.permissions (models/User.js), which is what the server's
// checkPermission() ultimately enforces.
const PERMISSIONS = [
  'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
  'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
  'credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete',
  'projects.view', 'projects.create', 'projects.edit', 'projects.delete',
  'boards.view', 'boards.create', 'boards.edit', 'boards.delete', // projects.* kept until scripts/cleanup-legacy-projects.js
  'quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete',
  'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete',
  'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete',
  'leaves.view', 'leaves.create', 'leaves.manage',
  'reports.view', 'reports.export',
  'team.view', 'team.manage',
  'settings.view', 'settings.manage',
  'users.view', 'users.create', 'users.edit', 'users.delete',
  'broadcasts.view', 'broadcasts.create', 'broadcasts.edit', 'broadcasts.delete', 'broadcasts.send',
  'calendar.view', 'calendar.create', 'calendar.edit', 'calendar.delete',
  'kpis.view_all', 'kpis.manage'
];

module.exports = { PERMISSIONS };

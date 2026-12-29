// Default permission set applied when a user's Access Level is set or changed.
// superadmin is intentionally omitted — it bypasses permission checks entirely
// (see checkPermission middleware), so no stored default applies to it.
const { BILLING_ENABLED } = require('./featureFlags');

const defaults = {
  admin: [
    'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
    'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
    'credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete',
    'boards.view', 'boards.create', 'boards.edit', 'boards.delete',
    'quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete',
    'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete',
    'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete',
    'leaves.view', 'leaves.create', 'leaves.manage',
    'attendance.view', 'attendance.mark', 'attendance.manage',
    'reports.view', 'reports.export',
    'team.view', 'team.manage',
    'kpis.view_all', 'kpis.manage',
    'calendar.view'
    // deliberately excludes settings.* and users.*
  ],
  fte: [
    'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
    'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
    'boards.view', 'boards.create', 'boards.edit', 'boards.delete',
    'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete',
    'leaves.view', 'leaves.create',
    'attendance.view', 'attendance.mark',
    'calendar.view'
  ],
  intern: [
    'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
    'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
    'boards.view', 'boards.create', 'boards.edit', 'boards.delete',
    'leaves.view', 'leaves.create',
    'attendance.view', 'attendance.mark',
    'calendar.view'
  ]
};

// Quotes/invoices are disconnected: new users and role changes don't get permissions for them.
const withoutBilling = (perms) => (BILLING_ENABLED ? perms : perms.filter((p) => !/^(quotes|invoices)\./.test(p)));

module.exports = Object.fromEntries(Object.entries(defaults).map(([role, perms]) => [role, withoutBilling(perms)]));

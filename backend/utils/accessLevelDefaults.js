// Default permission set applied when a user's Access Level is set or changed.
// superadmin is intentionally omitted — it bypasses permission checks entirely
// (see checkPermission middleware), so no stored default applies to it.
const { BILLING_ENABLED } = require('./featureFlags');

const defaults = {
  admin: [
    'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
    'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
    'credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete',
    'projects.view', 'projects.create', 'projects.edit', 'projects.delete',
    'quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete',
    'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete',
    'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete',
    'leaves.view', 'leaves.create', 'leaves.manage',
    'reports.view', 'reports.export',
    'team.view', 'team.manage',
    'kpis.view_all', 'kpis.manage'
    // deliberately excludes settings.* and users.*
  ],
  fte: [
    'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
    'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
    'projects.view', 'projects.create', 'projects.edit', 'projects.delete',
    'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete',
    'leaves.view', 'leaves.create'
  ],
  intern: [
    'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
    'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
    'projects.view', 'projects.create', 'projects.edit', 'projects.delete',
    'leaves.view', 'leaves.create'
  ]
};

// Quotes/invoices are disconnected: new users and role changes don't get permissions for them.
const withoutBilling = (perms) => (BILLING_ENABLED ? perms : perms.filter((p) => !/^(quotes|invoices)\./.test(p)));

module.exports = Object.fromEntries(Object.entries(defaults).map(([role, perms]) => [role, withoutBilling(perms)]));

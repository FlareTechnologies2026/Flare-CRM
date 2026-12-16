// The permission groups shown wherever permissions are edited (a user's permissions, a role's permissions).
// Every permission here must exist in backend/utils/permissions.js (the server validates against that list).
import { BILLING_ENABLED } from '../config/features';

const BILLING_GROUPS = new Set(['Quotes', 'Invoices']);

export const ALL_PERMISSION_GROUPS = [
  { group: 'Leads and Investors',  perms: ['leads.view', 'leads.create', 'leads.edit', 'leads.delete'] },
  { group: 'Clients', perms: ['clients.view', 'clients.create', 'clients.edit', 'clients.delete'] },
  { group: 'Credentials', icon: '🔑', perms: ['credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete'] },
  { group: 'Boards', perms: ['boards.view', 'boards.create', 'boards.edit', 'boards.delete'] },
  { group: 'Quotes', perms: ['quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete'] },
  { group: 'Invoices', icon: '💰', perms: ['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete'] },
  { group: 'Expenses', icon: '💳', perms: ['expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete', 'expenses.manage_all'] },
  { group: 'Leave', icon: '🌴', perms: ['leaves.view', 'leaves.create', 'leaves.manage', 'leaves.override'] },
  { group: 'Attendance', icon: '🕘', perms: ['attendance.view', 'attendance.mark', 'attendance.manage'] },
  { group: 'Broadcasts', icon: '📣', perms: ['broadcasts.view', 'broadcasts.create', 'broadcasts.edit', 'broadcasts.delete', 'broadcasts.send'] },
  { group: 'Calendar', icon: '📅', perms: ['calendar.view', 'calendar.create', 'calendar.edit', 'calendar.delete'] },
  { group: 'KPIs', icon: '🎯', perms: ['kpis.view_all', 'kpis.manage', 'kpis.review'] },
  { group: 'Agreements', icon: '📄', perms: ['agreements.view', 'agreements.create', 'agreements.delete'] },
  { group: 'Reports', icon: '📊', perms: ['reports.view', 'reports.export', 'reports.send'] },
  { group: 'Team', icon: '👥', perms: ['team.view', 'team.manage'] },
  { group: 'Settings', icon: '⚙️', perms: ['settings.view', 'settings.manage'] },
  { group: 'Users', icon: '🔐', perms: ['users.view', 'users.create', 'users.edit', 'users.delete'] }
];
// Quote/invoice permissions are hidden while billing is disconnected (an existing grant is left untouched).
export const AVAILABLE_PERMISSIONS = ALL_PERMISSION_GROUPS.filter((g) => BILLING_ENABLED || !BILLING_GROUPS.has(g.group));


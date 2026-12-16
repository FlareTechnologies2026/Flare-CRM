import {
  HomeIcon,
  UserGroupIcon,
  BuildingOfficeIcon,
  Squares2X2Icon,
  DocumentTextIcon,
  CurrencyDollarIcon,
  CalendarDaysIcon,
  UsersIcon,
  ChartBarIcon,
  Cog6ToothIcon,
  ShieldCheckIcon,
  MegaphoneIcon,
  CalendarIcon,
  PresentationChartLineIcon,
  DocumentCheckIcon,
  BanknotesIcon,
  ClockIcon,
} from '@heroicons/react/24/outline';
import { BILLING_ENABLED } from '../../config/features';

// The one list of where people can go. `primary` items are the top bar's pills (and the phone's bottom bar); the
// others are the round buttons of the icon rail. `short` is the label where space is tight. Permission = the one
// needed to see the item (Super Admin sees everything).
export const NAV_ITEMS = [
  { name: 'Dashboard', href: '/dashboard', icon: HomeIcon, permission: null, primary: true },
  { name: 'KPIs', href: '/kpis', icon: PresentationChartLineIcon, permission: null, primary: true },
  { name: 'Leads and Investors', short: 'Leads', href: '/leads', icon: UserGroupIcon, permission: 'leads.view', primary: true },
  { name: 'Clients', href: '/clients', icon: BuildingOfficeIcon, permission: 'clients.view', primary: true },
  { name: 'Boards', href: '/boards', icon: Squares2X2Icon, permission: 'boards.view', primary: true },
  { name: 'Calendar', href: '/calendar', icon: CalendarIcon, permission: 'calendar.view', primary: true },
  { name: 'Reports', href: '/reports', icon: ChartBarIcon, permission: 'reports.view', primary: true },
  { name: 'Quotes', href: '/quotes', icon: DocumentTextIcon, permission: 'quotes.view', billing: true },
  { name: 'Invoices', href: '/invoices', icon: BanknotesIcon, permission: 'invoices.view', billing: true },
  { name: 'Expenses', href: '/expenses', icon: CurrencyDollarIcon, permission: 'expenses.view' },
  { name: 'Leave', href: '/leave', icon: CalendarDaysIcon, permission: 'leaves.view' },
  { name: 'Attendance', href: '/attendance', icon: ClockIcon, permission: 'attendance.view', feature: 'attendance' },
  { name: 'Broadcasts', href: '/broadcasts', icon: MegaphoneIcon, permission: 'broadcasts.view' },
  { name: 'Agreements', href: '/agreements', icon: DocumentCheckIcon, permission: 'agreements.view' },
  { name: 'Team', href: '/team', icon: UsersIcon, permission: 'team.view' },
  { name: 'Settings', href: '/settings', icon: Cog6ToothIcon, permission: 'settings.view', admin: true },
  { name: 'User Management', href: '/user-management', icon: ShieldCheckIcon, permission: 'users.view', admin: true },
].filter((item) => BILLING_ENABLED || !item.billing);

export const hasPermission = (user, perm) => !perm || user?.role === 'superadmin' || (user?.permissions || []).includes(perm);

// `features`: an item with a `feature` is shown only while that feature is switched on, for example { attendance: true }.
export const navFor = (user, features = {}) => {
  const visible = NAV_ITEMS.filter((item) => hasPermission(user, item.permission) && (!item.feature || features[item.feature]));
  return {
    all: visible,
    primary: visible.filter((i) => i.primary),
    utility: visible.filter((i) => !i.primary && !i.admin),
    admin: visible.filter((i) => i.admin)
  };
};

// Active for the item's own path and anything under it (/kpis/goals/1 -> KPIs)
export const isActivePath = (pathname, href) => pathname === href || pathname.startsWith(`${href}/`);

// What the person does (their job role) is shown before their access level
export const roleLabelFor = (user, jobRoleLabel) => {
  if (!user) return '';
  if (user.role === 'superadmin') return 'CEO · Super Admin';
  return jobRoleLabel(user.jobRole) || { admin: 'Admin', fte: user.title || 'Team Member', intern: user.title || 'Intern' }[user.role] || user.roleName || user.role;
};

export const initialsOf = (user) => `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || user?.firstName?.[1] || ''}`.toUpperCase();

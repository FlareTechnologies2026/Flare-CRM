import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { getTheme } from '../../theme/roleThemes';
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
  XMarkIcon,
  ArrowRightOnRectangleIcon,
  ShieldCheckIcon,
  MegaphoneIcon,
  CalendarIcon,
  PresentationChartLineIcon,
  DocumentCheckIcon,
} from '@heroicons/react/24/outline';
import { useJobRoles } from '../../context/JobRolesContext';

import { BILLING_ENABLED } from '../../config/features';

const BILLING_NAV = new Set(['/quotes', '/invoices']);

const ALL_NAV_ITEMS = [
  { name: 'Dashboard', href: '/dashboard', icon: HomeIcon, permission: null },
  { name: 'KPIs', href: '/kpis', icon: PresentationChartLineIcon, permission: null },
  { name: 'Leads and Investors', href: '/leads', icon: UserGroupIcon, permission: 'leads.view' },
  { name: 'Clients', href: '/clients', icon: BuildingOfficeIcon, permission: 'clients.view' },
  { name: 'Boards', href: '/boards', icon: Squares2X2Icon, permission: 'boards.view' },
  { name: 'Quotes', href: '/quotes', icon: DocumentTextIcon, permission: 'quotes.view' },
  { name: 'Invoices', href: '/invoices', icon: CurrencyDollarIcon, permission: 'invoices.view' },
  { name: 'Expenses', href: '/expenses', icon: CurrencyDollarIcon, permission: 'expenses.view' },
  { name: 'Calendar', href: '/calendar', icon: CalendarIcon, permission: 'calendar.view' },
  { name: 'Broadcasts', href: '/broadcasts', icon: MegaphoneIcon, permission: 'broadcasts.view' },
  { name: 'Leave', href: '/leave', icon: CalendarDaysIcon, permission: 'leaves.view' },
  { name: 'Agreements', href: '/agreements', icon: DocumentCheckIcon, permission: 'agreements.view' },
  { name: 'Team', href: '/team', icon: UsersIcon, permission: 'team.view' },
  { name: 'Reports', href: '/reports', icon: ChartBarIcon, permission: 'reports.view' },
];

const VISIBLE_NAV_ITEMS = ALL_NAV_ITEMS.filter((item) => BILLING_ENABLED || !BILLING_NAV.has(item.href));

const hasPermission = (user, perm) =>
  !perm || user?.role === 'superadmin' || (user?.permissions || []).includes(perm);

const adminNav = [
  { name: 'Settings', href: '/settings', icon: Cog6ToothIcon, permission: 'settings.view' },
];

const superadminNav = [
  { name: 'User Management', href: '/user-management', icon: ShieldCheckIcon, permission: 'users.view' },
];

const Sidebar = ({ isOpen, onClose }) => {
  const { jobRoleLabel } = useJobRoles();
  const { user, logout } = useAuth();
  const { isDarkMode } = useTheme();
  const theme = getTheme(user?.role, isDarkMode);
  const navItems = VISIBLE_NAV_ITEMS.filter(item => hasPermission(user, item.permission));

  const adminItems = [...adminNav, ...superadminNav].filter(item =>
    hasPermission(user, item.permission)
  );

  const jobLabel = jobRoleLabel(user?.jobRole); // what they do (drives their KPIs); preferred over the access level
  const roleLabel = (user?.role === 'superadmin' ? 'CEO · Super Admin' : jobLabel) || {
    admin: 'Admin',
    fte: user?.title || 'Team Member',
    project_manager: user?.title || 'Project Manager',
    sales: 'Growth & Data Lead',
    developer: user?.title || 'Developer',
    intern: user?.title || 'Intern',
  }[user?.role] || user?.roleName || user?.role;

  return (
    <div
      className={`fixed inset-y-0 left-0 z-30 w-72 transform transition-transform duration-300 ease-in-out lg:translate-x-0 ${
        isOpen ? 'translate-x-0' : '-translate-x-full'
      }`}
      style={{ background: theme.sidebar }}
    >
      <div className="flex flex-col h-full">

        {/* Logo */}
        <div
          className="flex items-center gap-3 h-20 px-6"
          style={{ borderBottom: `1px solid ${theme.sidebarBorder}` }}
        >
          <img
            src="/admin/logo.png.png"
            alt="Flare"
            className="h-10 w-10 object-contain rounded-xl flex-shrink-0"
          />
          <div className="flex-1 min-w-0">
            <p className="text-white font-bold text-sm leading-tight">Flare Technologies</p>
            <p className="text-xs leading-tight" style={{ color: theme.accent }}>CRM Portal</p>
          </div>
          <button
            onClick={onClose}
            className="lg:hidden text-slate-400 hover:text-white p-1 rounded-lg"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-4 py-5 space-y-1 overflow-y-auto">
          <p className="px-3 mb-3 text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'rgba(255,255,255,0.3)' }}>
            Menu
          </p>
          {navItems.map((item) => (
            <NavLink
              key={item.name}
              to={item.href}
              onClick={onClose}
              className="flex items-center px-4 py-2.5 text-sm font-medium rounded-xl transition-all duration-200"
              style={({ isActive }) => isActive
                ? {
                    background: theme.activeNav,
                    color: theme.activeNavText,
                    boxShadow: `0 4px 14px ${theme.activeNavShadow}`,
                  }
                : { color: 'rgba(255,255,255,0.55)' }
              }
              onMouseEnter={e => {
                if (!e.currentTarget.classList.contains('active')) {
                  e.currentTarget.style.color = '#fff';
                  e.currentTarget.style.background = 'rgba(255,255,255,0.08)';
                }
              }}
              onMouseLeave={e => {
                if (!e.currentTarget.getAttribute('aria-current')) {
                  e.currentTarget.style.color = 'rgba(255,255,255,0.55)';
                  e.currentTarget.style.background = 'transparent';
                }
              }}
            >
              <item.icon className="h-5 w-5 mr-3 flex-shrink-0" />
              {item.name}
            </NavLink>
          ))}

          {/* Admin section — shown when user has settings.view and/or users.view */}
          {adminItems.length > 0 && (
            <>
              <div className="my-4" style={{ borderTop: `1px solid ${theme.sidebarBorder}` }} />
              <p className="px-3 mb-3 text-xs font-semibold uppercase tracking-wider"
                style={{ color: 'rgba(255,255,255,0.3)' }}>
                Administration
              </p>
              {adminItems.map((item) => (
                <NavLink
                  key={item.name}
                  to={item.href}
                  onClick={onClose}
                  className="flex items-center px-4 py-2.5 text-sm font-medium rounded-xl transition-all duration-200"
                  style={({ isActive }) => isActive
                    ? { background: theme.activeNav, color: '#fff', boxShadow: `0 4px 14px ${theme.activeNavShadow}` }
                    : { color: 'rgba(255,255,255,0.55)' }
                  }
                >
                  <item.icon className="h-5 w-5 mr-3 flex-shrink-0" />
                  {item.name}
                </NavLink>
              ))}
            </>
          )}
        </nav>

        {/* User card */}
        <div className="p-4" style={{ borderTop: `1px solid ${theme.sidebarBorder}` }}>
          <div
            className="flex items-center gap-3 p-3 rounded-xl"
            style={{ background: 'rgba(255,255,255,0.04)', border: `1px solid ${theme.sidebarBorder}` }}
          >
            <NavLink
              to="/profile"
              onClick={onClose}
              title="Your profile"
              className="flex items-center gap-3 flex-1 min-w-0"
            >
              <div
                className="h-9 w-9 rounded-xl flex items-center justify-center flex-shrink-0 font-bold text-sm"
                style={{ background: theme.avatarBg, color: theme.avatarText }}
              >
                {user?.firstName?.[0]}{user?.lastName?.[0] || user?.firstName?.[1] || ''}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {user?.firstName} {user?.lastName}
                </p>
                <p className="text-xs truncate" style={{ color: theme.accent }}>
                  {roleLabel}
                </p>
              </div>
            </NavLink>
            <button
              onClick={logout}
              title="Logout"
              className="p-1.5 rounded-lg transition-colors"
              style={{ color: 'rgba(255,255,255,0.4)' }}
              onMouseEnter={e => e.currentTarget.style.color = '#fff'}
              onMouseLeave={e => e.currentTarget.style.color = 'rgba(255,255,255,0.4)'}
            >
              <ArrowRightOnRectangleIcon className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Sidebar;

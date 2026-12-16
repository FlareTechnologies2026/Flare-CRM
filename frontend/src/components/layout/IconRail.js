import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronDoubleLeftIcon, ChevronDoubleRightIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../../context/AuthContext';
import { useAttendance } from '../../context/AttendanceContext';
import { navFor, isActivePath } from './navItems';

// Desktop: the sidebar for the secondary sections (expenses, leave, team, settings...), each with its icon and name,
// collapsible to icons only.
const RailLink = ({ item, active, collapsed }) => (
  <li>
    <NavLink to={item.href} title={collapsed ? item.name : undefined} aria-current={active ? 'page' : undefined}
      className={`flex h-11 items-center gap-3 rounded-full border ${collapsed ? 'mx-auto w-11 justify-center' : 'w-full px-3'} text-sm font-medium transition-all duration-200 active:scale-95 ${active
        ? 'border-transparent bg-ink text-white shadow-pill dark:bg-white dark:text-ink'
        : 'border-transparent text-slate-600 hover:bg-white hover:text-ink dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-white'}`}>
      <item.icon className="h-5 w-5 flex-shrink-0" />
      <span className={collapsed ? 'sr-only' : 'truncate'}>{item.name}</span>
    </NavLink>
  </li>
);

const IconRail = ({ collapsed, onToggle }) => {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const { enabled: attendance } = useAttendance();
  const { utility, admin } = navFor(user, { attendance });

  return (
    <aside aria-label="More sections" className={`fixed bottom-0 left-0 top-16 z-20 hidden flex-col items-center overflow-y-auto border-r border-slate-300 px-3 py-5 dark:border-white/10 lg:flex ${collapsed ? 'w-20' : 'w-56'}`}>
      <button type="button" onClick={onToggle} aria-expanded={!collapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className={`mb-3 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-white ${collapsed ? '' : 'self-end'}`}>
        {collapsed ? <ChevronDoubleRightIcon className="h-5 w-5" /> : <ChevronDoubleLeftIcon className="h-5 w-5" />}
      </button>
      <ul className="flex w-full flex-col gap-1">
        {utility.map((item) => <RailLink key={item.href} item={item} active={isActivePath(pathname, item.href)} collapsed={collapsed} />)}
      </ul>
      {admin.length > 0 && (
        <>
          <div className="my-4 h-px w-full flex-shrink-0 bg-ink-line dark:bg-white/10" />
          <ul className="flex w-full flex-col gap-1">
            {admin.map((item) => <RailLink key={item.href} item={item} active={isActivePath(pathname, item.href)} collapsed={collapsed} />)}
          </ul>
        </>
      )}
    </aside>
  );
};

export default IconRail;

import React, { Fragment } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Dialog, Transition } from '@headlessui/react';
import { XMarkIcon, ArrowRightOnRectangleIcon, MoonIcon, SunIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../../context/AuthContext';
import { useAttendance } from '../../context/AttendanceContext';
import { useTheme } from '../../context/ThemeContext';
import { useJobRoles } from '../../context/JobRolesContext';
import { navFor, isActivePath, roleLabelFor, initialsOf } from './navItems';

// Phones and tablets: every section in a glass drawer that slides in from the left (desktop uses the top bar + rail).
const Sidebar = ({ isOpen, onClose }) => {
  const { user, logout } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();
  const { jobRoleLabel } = useJobRoles();
  const { pathname } = useLocation();
  const { enabled: attendance } = useAttendance();
  const { primary, utility, admin } = navFor(user, { attendance });

  const group = (title, items) => items.length > 0 && (
    <div className="space-y-1">
      <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</p>
      {items.map((item) => {
        const active = isActivePath(pathname, item.href);
        return (
          <NavLink key={item.href} to={item.href} onClick={onClose} aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium transition-all ${active ? 'bg-ink text-white shadow-pill dark:bg-white dark:text-ink' : 'text-slate-600 hover:bg-white/80 dark:text-slate-300 dark:hover:bg-white/[0.06]'}`}>
            <item.icon className="h-5 w-5 flex-shrink-0" /> {item.name}
          </NavLink>
        );
      })}
    </div>
  );

  return (
    <Transition show={isOpen} as={Fragment}>
      <Dialog as="div" className="relative z-50 lg:hidden" onClose={onClose}>
        <Transition.Child as={Fragment} enter="ease-out duration-300" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-200" leaveFrom="opacity-100" leaveTo="opacity-0">
          <div className="fixed inset-0 bg-slate-900/25 backdrop-blur-sm" />
        </Transition.Child>
        <Transition.Child as={Fragment} enter="transition ease-[cubic-bezier(0.2,0.8,0.2,1)] duration-300" enterFrom="-translate-x-full" enterTo="translate-x-0"
          leave="transition ease-in duration-200" leaveFrom="translate-x-0" leaveTo="-translate-x-full">
          <Dialog.Panel className="fixed inset-y-2 left-2 flex w-[min(20rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-[28px] border border-white/70 bg-[#eef1f6]/95 shadow-lift backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#111318]/95">
            <div className="flex items-center gap-3 px-5 py-4">
              <img src="/admin/logo.png.png" alt="" className="h-9 w-9 rounded-2xl bg-white object-contain p-0.5" />
              <Dialog.Title className="flex-1 text-[15px] font-semibold text-ink dark:text-white">FLARE <span className="font-normal text-slate-400">CRM</span></Dialog.Title>
              <button type="button" onClick={onClose} className="icon-btn !h-9 !w-9" aria-label="Close the menu"><XMarkIcon className="h-5 w-5" /></button>
            </div>
            <nav aria-label="All sections" className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
              {group('Main', primary)}
              {group('More', utility)}
              {group('Administration', admin)}
            </nav>
            <div className="flex items-center gap-3 border-t border-white/70 p-3 dark:border-white/[0.06]">
              <NavLink to="/profile" onClick={onClose} className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white dark:bg-white dark:text-ink">{initialsOf(user)}</span>
                <span className="min-w-0 text-xs">
                  <span className="block truncate font-semibold text-ink dark:text-white">{user?.firstName} {user?.lastName}</span>
                  <span className="block truncate text-slate-500">{roleLabelFor(user, jobRoleLabel)}</span>
                </span>
              </NavLink>
              <button type="button" onClick={toggleDarkMode} className="icon-btn !h-9 !w-9" aria-label={isDarkMode ? 'Light mode' : 'Dark mode'}>
                {isDarkMode ? <SunIcon className="h-5 w-5" /> : <MoonIcon className="h-5 w-5" />}
              </button>
              <button type="button" onClick={logout} className="icon-btn !h-9 !w-9" aria-label="Log out"><ArrowRightOnRectangleIcon className="h-5 w-5" /></button>
            </div>
          </Dialog.Panel>
        </Transition.Child>
      </Dialog>
    </Transition>
  );
};

export default Sidebar;

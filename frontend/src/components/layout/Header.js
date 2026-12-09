import React, { Fragment } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Menu, Transition } from '@headlessui/react';
import { LayoutGroup, motion } from 'framer-motion';
import { Bars3Icon, ArrowRightOnRectangleIcon, UserCircleIcon, MoonIcon, SunIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useJobRoles } from '../../context/JobRolesContext';
import { navFor, isActivePath, roleLabelFor, initialsOf } from './navItems';

// The top bar: brand, the main sections as pills (the active one is a black pill that slides between them), the light /
// dark switch and the profile menu. On phones the sections move to the bottom bar and the menu button opens
// the full list (Sidebar).
const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 };

const Header = ({ onMenuClick }) => {
  const { user, logout } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();
  const { jobRoleLabel } = useJobRoles();
  const { pathname } = useLocation();
  const { primary } = navFor(user);

  return (
    <header className="sticky top-0 z-30 border-b border-white/60 bg-white/55 backdrop-blur-xl dark:border-white/[0.06] dark:bg-[#0c0d11]/60">
      <div className="flex h-16 items-center gap-3 px-4 lg:px-6">
        <button type="button" onClick={onMenuClick} className="icon-btn !h-9 !w-9 lg:hidden" aria-label="Open the menu">
          <Bars3Icon className="h-5 w-5" />
        </button>

        <NavLink to="/dashboard" className="flex flex-shrink-0 items-center gap-2.5" aria-label="Flare CRM home">
          <img src="/admin/logo.png.png" alt="" className="h-9 w-9 rounded-2xl bg-white object-contain p-0.5 shadow-glass" />
          <span className="hidden text-[15px] font-semibold tracking-tight text-ink dark:text-white sm:inline">FLARE <span className="font-normal text-slate-400">CRM</span></span>
        </NavLink>

        {/* Main sections */}
        <LayoutGroup id="top-nav">
          <nav aria-label="Main" className="mx-auto hidden min-w-0 lg:block">
            <ul className="flex items-center gap-1 overflow-x-auto rounded-full p-1 [scrollbar-width:none]">
              {primary.map((item) => {
                const active = isActivePath(pathname, item.href);
                return (
                  <li key={item.href} className="relative">
                    <NavLink to={item.href} title={item.name} aria-current={active ? 'page' : undefined}
                      className={`relative z-10 block whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-medium transition-colors ${active ? 'text-white dark:text-ink' : 'text-slate-600 hover:text-ink dark:text-slate-400 dark:hover:text-white'}`}>
                      {active && <motion.span layoutId="nav-pill" transition={spring} className="absolute inset-0 -z-10 rounded-full bg-ink shadow-pill dark:bg-white" />}
                      {item.short || item.name}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </nav>
        </LayoutGroup>

        <div className="ml-auto flex flex-shrink-0 items-center gap-2 lg:ml-0">
          {/* Light / dark: two circles, the current one filled */}
          <div className="flex items-center gap-1 rounded-full border border-white/70 bg-white/50 p-0.5 backdrop-blur dark:border-white/[0.08] dark:bg-white/[0.04]" role="group" aria-label="Appearance">
            {[{ dark: true, Icon: MoonIcon, label: 'Dark mode' }, { dark: false, Icon: SunIcon, label: 'Light mode' }].map(({ dark, Icon, label }) => {
              const on = isDarkMode === dark;
              return (
                <button key={label} type="button" aria-label={label} aria-pressed={on} onClick={() => { if (!on) toggleDarkMode(); }}
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full transition-colors ${on ? 'text-white dark:text-ink' : 'text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-white'}`}>
                  {on && <motion.span layoutId="theme-pill" transition={spring} className="absolute inset-0 rounded-full bg-ink shadow-pill dark:bg-white" />}
                  <Icon className="relative h-4 w-4" />
                </button>
              );
            })}
          </div>

          <Menu as="div" className="relative">
            <Menu.Button className="flex items-center gap-2 rounded-full border border-white/70 bg-white/60 p-1 pr-1 backdrop-blur transition-all hover:shadow-glass dark:border-white/[0.08] dark:bg-white/[0.04] sm:pr-3" aria-label="Your account">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white dark:bg-white dark:text-ink">{initialsOf(user)}</span>
              <span className="hidden max-w-[9rem] truncate text-left text-xs leading-tight sm:block">
                <span className="block font-semibold text-ink dark:text-white">{user?.firstName} {user?.lastName}</span>
                <span className="block text-slate-500 dark:text-slate-400">{roleLabelFor(user, jobRoleLabel)}</span>
              </span>
            </Menu.Button>
            <Transition as={Fragment} enter="transition ease-[cubic-bezier(0.2,0.8,0.2,1)] duration-200" enterFrom="opacity-0 scale-95 -translate-y-1" enterTo="opacity-100 scale-100 translate-y-0"
              leave="transition ease-in duration-150" leaveFrom="opacity-100 scale-100" leaveTo="opacity-0 scale-95">
              <Menu.Items className="glass absolute right-0 mt-2 w-56 origin-top-right rounded-3xl p-1.5 focus:outline-none">
                <div className="px-3 py-2 sm:hidden">
                  <p className="text-sm font-semibold text-ink dark:text-white">{user?.firstName} {user?.lastName}</p>
                  <p className="text-xs text-slate-500">{roleLabelFor(user, jobRoleLabel)}</p>
                </div>
                <Menu.Item>
                  {({ active }) => (
                    <NavLink to="/profile" className={`flex items-center gap-2 rounded-full px-3 py-2 text-sm ${active ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'text-slate-700 dark:text-slate-200'}`}>
                      <UserCircleIcon className="h-4 w-4" /> Your profile
                    </NavLink>
                  )}
                </Menu.Item>
                <Menu.Item>
                  {({ active }) => (
                    <button type="button" onClick={logout} className={`flex w-full items-center gap-2 rounded-full px-3 py-2 text-sm ${active ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'text-slate-700 dark:text-slate-200'}`}>
                      <ArrowRightOnRectangleIcon className="h-4 w-4" /> Log out
                    </button>
                  )}
                </Menu.Item>
              </Menu.Items>
            </Transition>
          </Menu>
        </div>
      </div>
    </header>
  );
};

export default Header;

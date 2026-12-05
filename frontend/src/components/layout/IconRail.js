import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { MoonIcon, SunIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { navFor, isActivePath } from './navItems';

// Desktop: the slim rail of round buttons for the secondary sections (expenses, leave, team, settings...), each with a
// tooltip, and the light / dark switch at the bottom.
const RailLink = ({ item, active }) => (
  <li className="tooltip-trigger relative">
    <NavLink to={item.href} aria-label={item.name} aria-current={active ? 'page' : undefined}
      className={`flex h-11 w-11 items-center justify-center rounded-full border transition-all duration-200 active:scale-95 ${active
        ? 'border-transparent bg-ink text-white shadow-pill dark:bg-white dark:text-ink'
        : 'border-white/70 bg-white/60 text-slate-500 backdrop-blur hover:bg-white hover:text-ink hover:shadow-glass dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-400 dark:hover:bg-white/[0.1] dark:hover:text-white'}`}>
      <item.icon className="h-5 w-5" />
    </NavLink>
    <span className="tooltip left-14 top-1/2 -translate-y-1/2">{item.name}</span>
  </li>
);

const IconRail = () => {
  const { user } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();
  const { pathname } = useLocation();
  const { utility, admin } = navFor(user);

  return (
    <aside aria-label="More sections" className="fixed bottom-0 left-0 top-16 z-20 hidden w-20 flex-col items-center py-5 lg:flex">
      <ul className="flex flex-col items-center gap-2.5">
        {utility.map((item) => <RailLink key={item.href} item={item} active={isActivePath(pathname, item.href)} />)}
      </ul>
      {admin.length > 0 && (
        <>
          <div className="my-4 h-px w-8 bg-ink-line dark:bg-white/10" />
          <ul className="flex flex-col items-center gap-2.5">
            {admin.map((item) => <RailLink key={item.href} item={item} active={isActivePath(pathname, item.href)} />)}
          </ul>
        </>
      )}

      {/* Light / dark: two stacked circles, the current one filled */}
      <div className="mt-auto flex flex-col items-center gap-2 rounded-full border border-white/70 bg-white/50 p-1 backdrop-blur dark:border-white/[0.08] dark:bg-white/[0.04]" role="group" aria-label="Appearance">
        {[{ dark: true, Icon: MoonIcon, label: 'Dark mode' }, { dark: false, Icon: SunIcon, label: 'Light mode' }].map(({ dark, Icon, label }) => {
          const on = isDarkMode === dark;
          return (
            <button key={label} type="button" aria-label={label} aria-pressed={on} onClick={() => { if (!on) toggleDarkMode(); }}
              className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors ${on ? 'text-white dark:text-ink' : 'text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-white'}`}>
              {on && <motion.span layoutId="theme-pill" transition={{ type: 'spring', stiffness: 420, damping: 32 }} className="absolute inset-0 rounded-full bg-ink shadow-pill dark:bg-white" />}
              <Icon className="relative h-5 w-5" />
            </button>
          );
        })}
      </div>
    </aside>
  );
};

export default IconRail;

import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { EllipsisHorizontalIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../../context/AuthContext';
import { navFor, isActivePath } from './navItems';

// Phones: the first four main sections as a floating glass bar at the bottom, plus "More" for the full list.
const MobileTabBar = ({ onMore }) => {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const items = navFor(user).primary.slice(0, 4);

  return (
    <nav aria-label="Main" className="fixed inset-x-3 bottom-3 z-30 lg:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <ul className="glass flex items-center justify-around rounded-full p-1.5">
        {items.map((item) => {
          const active = isActivePath(pathname, item.href);
          return (
            <li key={item.href} className="relative flex-1">
              <NavLink to={item.href} aria-current={active ? 'page' : undefined}
                className={`relative z-10 flex flex-col items-center gap-0.5 rounded-full px-2 py-1.5 text-[10px] font-medium ${active ? 'text-white dark:text-ink' : 'text-slate-500 dark:text-slate-400'}`}>
                {active && <motion.span layoutId="tab-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} className="absolute inset-0 -z-10 rounded-full bg-ink dark:bg-white" />}
                <item.icon className="h-5 w-5" />
                {item.short || item.name}
              </NavLink>
            </li>
          );
        })}
        <li className="flex-1">
          <button type="button" onClick={onMore} className="flex w-full flex-col items-center gap-0.5 rounded-full px-2 py-1.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
            <EllipsisHorizontalIcon className="h-5 w-5" /> More
          </button>
        </li>
      </ul>
    </nav>
  );
};

export default MobileTabBar;

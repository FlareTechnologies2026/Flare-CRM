import React, { Fragment } from 'react';
import { Menu, Transition } from '@headlessui/react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useCurrency } from '../../context/CurrencyContext';
import { getTheme } from '../../theme/roleThemes';
import {
  Bars3Icon, SunIcon, MoonIcon,
  UserCircleIcon, ArrowRightOnRectangleIcon, Cog6ToothIcon,
} from '@heroicons/react/24/outline';
import { useJobRoles } from '../../context/JobRolesContext';

const Header = ({ onMenuClick }) => {
  const { jobRoleLabel } = useJobRoles();
  const { user, logout, isSuperAdmin } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();
  const { currency, setCurrency } = useCurrency();
  const navigate = useNavigate();
  const theme = getTheme(user?.role, isDarkMode);

  // All colours derived from theme — no hardcoded rgba-white
  const iconColor       = theme.textSecondary;
  const iconHoverColor  = theme.textPrimary;
  const dividerColor    = theme.headerBorder;
  const menuBg          = theme.headerBg;
  const menuBorder      = theme.headerBorder;
  const menuItemHoverBg = isDarkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)';
  const menuItemColor   = theme.textSecondary;
  const menuItemHoverC  = theme.textPrimary;
  const currencyToggleBg = isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
  const currencyInactive = theme.textSecondary;
  const menuButtonBg     = isDarkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)';

  const handleLogout = async () => { await logout(); navigate('/login'); };

  return (
    <header
      className="h-16 flex items-center justify-between px-6 sticky top-0 z-20 transition-colors duration-300"
      style={{ background: theme.headerBg, borderBottom: `1px solid ${theme.headerBorder}` }}
    >
      {/* Left */}
      <div className="flex items-center gap-4">
        {/* Mobile hamburger */}
        <button
          onClick={onMenuClick}
          className="lg:hidden p-2 rounded-xl transition-colors"
          style={{ color: iconColor }}
          onMouseEnter={e => e.currentTarget.style.color = iconHoverColor}
          onMouseLeave={e => e.currentTarget.style.color = iconColor}
        >
          <Bars3Icon className="h-6 w-6" />
        </button>

        {/* Brand */}
        <div className="hidden md:flex items-center gap-2">
          <img src="/admin/logo.png.png" alt="Flare" className="h-7 w-7 object-contain rounded-lg" />
          <span className="text-sm font-semibold" style={{ color: theme.accent }}>Flare Technologies</span>
        </div>
      </div>

      {/* Right */}
      <div className="flex items-center gap-2">

        {/* Currency toggle — superadmin only */}
        {isSuperAdmin && (
          <div className="hidden sm:flex items-center rounded-xl p-1 gap-0.5" style={{ background: currencyToggleBg }}>
            {['INR', 'USD'].map(c => (
              <button
                key={c}
                onClick={() => setCurrency(c)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg transition-all duration-200"
                style={currency === c
                  ? { background: theme.accent, color: '#fff', boxShadow: `0 2px 8px ${theme.accent}40` }
                  : { color: currencyInactive, background: 'transparent' }
                }
              >
                {c === 'INR' ? '₹ INR' : '$ USD'}
              </button>
            ))}
          </div>
        )}

        {/* Dark / light toggle */}
        <button
          onClick={toggleDarkMode}
          className="p-2.5 rounded-xl transition-colors"
          style={{ color: iconColor }}
          onMouseEnter={e => e.currentTarget.style.color = iconHoverColor}
          onMouseLeave={e => e.currentTarget.style.color = iconColor}
        >
          {isDarkMode ? <SunIcon className="h-5 w-5" /> : <MoonIcon className="h-5 w-5" />}
        </button>

        {/* Divider */}
        <div className="w-px h-6 mx-1" style={{ background: dividerColor }} />

        {/* User dropdown */}
        <Menu as="div" className="relative">
          <Menu.Button
            className="flex items-center gap-2.5 p-1.5 rounded-xl transition-colors"
            style={{ background: menuButtonBg }}
          >
            <div
              className="h-8 w-8 rounded-xl flex items-center justify-center font-bold text-sm flex-shrink-0"
              style={{ background: theme.avatarBg, color: '#fff' }}
            >
              {user?.firstName?.[0]}{user?.lastName?.[0] || user?.firstName?.[1] || ''}
            </div>
            <div className="hidden md:block text-left pr-1">
              <p className="text-sm font-semibold leading-tight" style={{ color: theme.textPrimary }}>
                {user?.firstName} {user?.lastName}
              </p>
              <p className="text-xs leading-tight" style={{ color: theme.accent }}>
                {jobRoleLabel(user?.jobRole) || user?.title || user?.role}
              </p>
            </div>
          </Menu.Button>

          <Transition
            as={Fragment}
            enter="transition ease-out duration-100"
            enterFrom="transform opacity-0 scale-95"
            enterTo="transform opacity-100 scale-100"
            leave="transition ease-in duration-75"
            leaveFrom="transform opacity-100 scale-100"
            leaveTo="transform opacity-0 scale-95"
          >
            <Menu.Items
              className="absolute right-0 mt-2 w-56 rounded-2xl focus:outline-none p-1.5"
              style={{
                background: menuBg,
                border: `1px solid ${menuBorder}`,
                boxShadow: isDarkMode
                  ? '0 16px 48px rgba(0,0,0,0.6)'
                  : '0 8px 32px rgba(0,0,0,0.12)',
              }}
            >
              {/* User info */}
              <div className="px-3 py-2.5 mb-1" style={{ borderBottom: `1px solid ${menuBorder}` }}>
                <p className="text-sm font-semibold" style={{ color: theme.textPrimary }}>
                  {user?.firstName} {user?.lastName}
                </p>
                <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>{user?.email}</p>
              </div>

              <Menu.Item>
                {({ active }) => (
                  <button
                    onClick={() => navigate('/profile')}
                    className="flex items-center w-full px-3 py-2 text-sm rounded-xl transition-colors"
                    style={{
                      color: active ? menuItemHoverC : menuItemColor,
                      background: active ? menuItemHoverBg : 'transparent',
                    }}
                  >
                    <UserCircleIcon className="h-4 w-4 mr-2.5 flex-shrink-0" />
                    Profile
                  </button>
                )}
              </Menu.Item>

              {isSuperAdmin && (
                <Menu.Item>
                  {({ active }) => (
                    <button
                      onClick={() => navigate('/settings')}
                      className="flex items-center w-full px-3 py-2 text-sm rounded-xl transition-colors"
                      style={{
                        color: active ? menuItemHoverC : menuItemColor,
                        background: active ? menuItemHoverBg : 'transparent',
                      }}
                    >
                      <Cog6ToothIcon className="h-4 w-4 mr-2.5 flex-shrink-0" />
                      Settings
                    </button>
                  )}
                </Menu.Item>
              )}

              <div className="my-1.5 mx-1" style={{ borderTop: `1px solid ${menuBorder}` }} />

              <Menu.Item>
                {({ active }) => (
                  <button
                    onClick={handleLogout}
                    className="flex items-center w-full px-3 py-2 text-sm rounded-xl transition-colors"
                    style={{
                      color: '#EF4444',
                      background: active ? 'rgba(239,68,68,0.08)' : 'transparent',
                    }}
                  >
                    <ArrowRightOnRectangleIcon className="h-4 w-4 mr-2.5 flex-shrink-0" />
                    Sign out
                  </button>
                )}
              </Menu.Item>
            </Menu.Items>
          </Transition>
        </Menu>
      </div>
    </header>
  );
};

export default Header;

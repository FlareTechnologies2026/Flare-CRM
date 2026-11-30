import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useCurrency } from '../../context/CurrencyContext';
import { getTheme } from '../../theme/roleThemes';
import { Bars3Icon, SunIcon, MoonIcon } from '@heroicons/react/24/outline';

const Header = ({ onMenuClick }) => {
  const { user, isSuperAdmin } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();
  const { currency, setCurrency } = useCurrency();
  const theme = getTheme(user?.role, isDarkMode);

  // All colours derived from theme — no hardcoded rgba-white
  const iconColor       = theme.textSecondary;
  const iconHoverColor  = theme.textPrimary;
  const currencyToggleBg = isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
  const currencyInactive = theme.textSecondary;

  return (
    <header
      className="h-16 flex items-center justify-between gap-4 px-6 sticky top-0 z-20 transition-colors duration-300"
      style={{ background: theme.headerBg, borderBottom: `1px solid ${theme.headerBorder}` }}
    >
      {/* Left */}
      <div className="flex items-center gap-4 min-w-0">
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

        {/* Page title slot: pages render their title here with a portal */}
        <div id="header-page-title" className="min-w-0" />
      </div>

      {/* Right */}
      <div className="flex items-center gap-2 flex-shrink-0">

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
      </div>
    </header>
  );
};

export default Header;

import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { getTheme } from '../../theme/roleThemes';
import { formatKpiValue } from './KpiValue';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// A bullet graph: one neutral track, a bar for the actual, a solid tick for the target and (for a KPI that builds up
// during an open period) a dashed tick for where it should be by today. No red/amber/green bands: the status pill
// carries the verdict. Only the bar's width is capped; the numbers are not.
const KpiBulletBar = ({ actual, target, expected, unit, direction, className = '' }) => {
  const { user } = useAuth();
  const { isDarkMode } = useTheme();
  const accent = getTheme(user?.role, isDarkMode).accent;

  const a = actual == null ? 0 : Number(actual);
  const hasTarget = target !== null && target !== undefined;
  const t = hasTarget ? Number(target) : 0;
  const higher = direction !== 'lower_is_better';
  const peak = Math.max(a, hasTarget ? t : 0, expected || 0);
  const scale = (higher ? 1.1 : 1.15) * (peak > 0 ? peak : 1);
  const pct = (v) => clamp((v / scale) * 100, 0, 100);

  const parts = [`Actual ${formatKpiValue(actual, unit)}`];
  if (hasTarget) parts.push(`target ${formatKpiValue(target, unit)}`);
  if (expected != null) parts.push(`expected by today ${formatKpiValue(expected, unit)}`);

  return (
    <div role="img" aria-label={parts.join(', ')} className={`relative h-2.5 w-full rounded-full bg-gray-200 dark:bg-gray-700 ${className}`}>
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${actual == null ? 0 : pct(a)}%`, background: accent }} />
      {expected != null && hasTarget && (
        <div className="absolute -top-1 -bottom-1 w-0 border-l-2 border-dashed border-gray-500 dark:border-gray-300" style={{ left: `${pct(expected)}%` }} />
      )}
      {hasTarget && (
        <div className="absolute -top-1 -bottom-1 w-0.5 rounded bg-gray-900 dark:bg-white" style={{ left: `calc(${pct(t)}% - 1px)` }} />
      )}
    </div>
  );
};

export default KpiBulletBar;

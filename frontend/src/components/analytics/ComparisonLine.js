import React from 'react';
import { ArrowTrendingDownIcon, ArrowTrendingUpIcon, MinusIcon } from '@heroicons/react/24/outline';
import { formatKpiValue } from '../kpis/KpiValue';
import { statusMeta } from '../kpis/kpiStatus';

const CHANGE = {
  improved: { Icon: ArrowTrendingUpIcon, text: 'Improved', tone: 'text-green-700 dark:text-green-400' },
  declined: { Icon: ArrowTrendingDownIcon, text: 'Declined', tone: 'text-red-700 dark:text-red-400' },
  same: { Icon: MinusIcon, text: 'Unchanged', tone: 'text-gray-600 dark:text-gray-300' },
};

const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '');

// The change in value, in the form that is meaningful for the unit: points for percentages, absolute for the rest,
// and a % change only when the previous value was above zero (the server leaves deltaPct null otherwise).
export function deltaText(c, unit) {
  if (c.deltaPp != null) return `${sign(c.deltaPp)}${Math.abs(c.deltaPp).toLocaleString('en-IN', { maximumFractionDigits: 1 })} pp`;
  if (c.deltaAbs != null) {
    const abs = formatKpiValue(Math.abs(c.deltaAbs), unit);
    return `${sign(c.deltaAbs)}${abs}${c.deltaPct != null ? ` (${sign(c.deltaPct)}${Math.abs(c.deltaPct)}%)` : ''}`;
  }
  return null;
}

/**
 * "Sep: 31 · ✓ Achieved · ↑ +4 vs Sep" — the previous result of the same assignment, how it changed, and whether the
 * target moved. `comparison` comes from the server. `prevLabel` is the previous period's short name.
 * compact: just the change (for table cells).
 */
const ComparisonLine = ({ comparison, unit, target, prevLabel = 'previous period', compact = false }) => {
  if (!comparison) return null;
  if (!comparison.prev) return <span className="text-xs text-gray-400">Not assigned in {prevLabel}</span>;

  const { prev } = comparison;
  const { Icon: StatusIcon, label } = statusMeta(prev.status);
  const change = CHANGE[comparison.statusChange];
  const delta = deltaText(comparison, unit);

  const changePart = (
    <>
      {change && <span className={`inline-flex items-center gap-1 ${change.tone}`}><change.Icon className="h-3.5 w-3.5" aria-hidden="true" />{change.text}</span>}
      {delta && <span className="text-gray-700 dark:text-gray-200">{delta}</span>}
      {comparison.liveVsFinal && <span className="text-gray-400">so far vs final</span>}
    </>
  );
  if (compact) return <span className="inline-flex flex-wrap items-center gap-x-2 text-xs">{changePart}{!change && !delta && <span className="text-gray-400">—</span>}</span>;

  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400">
      <span>{prevLabel}: <span className="font-medium text-gray-700 dark:text-gray-200">{formatKpiValue(prev.actual, unit)}</span></span>
      <span className="inline-flex items-center gap-1"><StatusIcon className="h-3.5 w-3.5" aria-hidden="true" />{label}</span>
      {changePart}
      {comparison.targetChanged && <span>Target {prev.target == null ? 'none' : formatKpiValue(prev.target, unit)} → {target == null ? 'none' : formatKpiValue(target, unit)}</span>}
    </p>
  );
};

export default ComparisonLine;

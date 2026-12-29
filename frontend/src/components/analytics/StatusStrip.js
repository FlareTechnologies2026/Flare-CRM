import React from 'react';
import { Link } from 'react-router-dom';
import { statusMeta } from '../kpis/kpiStatus';
import { formatKpiValue } from '../kpis/KpiValue';

const TONE = {
  success: 'border-green-200 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-900/20 dark:text-green-300',
  warning: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-300',
  danger: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300',
  gray: 'border-gray-200 bg-gray-50 text-gray-600 dark:border-gray-700 dark:bg-[#0d0d0d] dark:text-gray-300',
};

// "Jun" / "Q2" / "W41" from the server's period label or key
const shortLabel = (p) => {
  const label = p.label || p.key || '';
  if (/^Week of/.test(label)) return label.replace('Week of ', '');
  if (/^Q\d/.test(label)) return label.split(' ')[0];
  return label.split(' ')[0].slice(0, 3);
};

/**
 * A row of small period cells for one KPI: result (icon + short label + value), "not assigned" (dashed) or
 * "before tracking began" (muted). `periods` are the server's labelled periods, `cells` align with them.
 * hrefFor(cell, index) returns where a result cell links to.
 */
const StatusStrip = ({ periods, cells, hrefFor, unit }) => (
  <ol className="flex flex-wrap items-stretch gap-1.5" aria-label="Status in recent periods">
    {cells.map((cell, i) => {
      const p = periods[i] || {};
      const short = shortLabel(p);
      if (cell.kind === 'result') {
        const { label, variant, Icon } = statusMeta(cell.status);
        const inner = (
          <>
            <span className="text-[11px] font-medium">{short}</span>
            <span className="inline-flex items-center gap-1 text-xs font-semibold">
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {formatKpiValue(cell.actual, unit || cell.unit)}
            </span>
            <span className="sr-only">{`${p.label}: ${label}`}</span>
          </>
        );
        const cls = `flex min-w-[3.5rem] flex-col items-center rounded-lg border px-2 py-1 ${TONE[variant] || TONE.gray}`;
        return (
          <li key={i} title={`${p.label}: ${label}${cell.state === 'open' ? ' (so far)' : ''}`}>
            {hrefFor ? <Link to={hrefFor(cell, i)} className={`${cls} hover:opacity-80`}>{inner}</Link> : <span className={cls}>{inner}</span>}
          </li>
        );
      }
      const before = cell.kind === 'before_history';
      return (
        <li key={i} title={`${p.label}: ${before ? 'before KPI tracking began' : 'not assigned'}`}>
          <span className={`flex min-w-[3.5rem] flex-col items-center rounded-lg border px-2 py-1 text-gray-400 dark:text-gray-500 ${before ? 'border-transparent bg-gray-50 dark:bg-gray-800/50' : 'border-dashed border-gray-300 dark:border-gray-600'}`}>
            <span className="text-[11px] font-medium">{short}</span>
            <span className="text-xs" aria-hidden="true">{before ? 'n/a' : '—'}</span>
            <span className="sr-only">{`${p.label}: ${before ? 'before KPI tracking began' : 'not assigned'}`}</span>
          </span>
        </li>
      );
    })}
  </ol>
);

export default StatusStrip;

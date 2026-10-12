import React from 'react';
import { statusMeta } from '../kpis/kpiStatus';

// Counts per bucket as icon + number pairs (never colour alone), with a spoken summary for screen readers.
// `counts` is the server's summary ({ good, band, bad, awaiting, notEvaluable, unavailable }).
const ITEMS = [
  { key: 'good', status: 'achieved', label: 'on target', tone: 'text-green-600 dark:text-green-400' },
  { key: 'band', status: 'at_risk', label: 'slightly below target', tone: 'text-amber-600 dark:text-amber-400' },
  { key: 'bad', status: 'off_track', label: 'well below target', tone: 'text-red-600 dark:text-red-400' },
  { key: 'awaiting', status: 'not_reported', label: 'awaiting an update', tone: 'text-gray-600 dark:text-gray-300' },
  { key: 'notEvaluable', status: 'too_early', label: 'not yet evaluable', tone: 'text-gray-500 dark:text-gray-400' },
  { key: 'unavailable', status: 'unavailable', label: 'unavailable', tone: 'text-gray-500 dark:text-gray-400' },
];

const BucketCounts = ({ counts, className = '' }) => {
  if (!counts) return <span className="text-sm text-gray-400">—</span>;
  const shown = ITEMS.filter((i) => counts[i.key] > 0);
  if (!shown.length) return <span className="text-sm text-gray-400">No KPIs</span>;
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`} aria-label={shown.map((i) => `${counts[i.key]} ${i.label}`).join(', ')} role="group">
      {shown.map((i) => {
        const { Icon } = statusMeta(i.status);
        return (
          <span key={i.key} title={`${counts[i.key]} ${i.label}`} className={`inline-flex items-center gap-1 text-sm font-medium ${i.tone}`}>
            <Icon className="h-4 w-4" aria-hidden="true" />
            <span aria-hidden="true">{counts[i.key]}</span>
          </span>
        );
      })}
    </span>
  );
};

export default BucketCounts;

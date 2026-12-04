import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import KpiStatusPill from './KpiStatusPill';
import KpiValue, { formatKpiValue } from './KpiValue';
import KpiBulletBar from './KpiBulletBar';
import SourceTag from './SourceTag';
import { formatIst } from './kpiStatus';

const targetText = (row) => {
  const { target, definition } = row;
  if (target === null || target === undefined) return 'No target';
  const lower = definition.direction === 'lower_is_better';
  const prefix = lower ? '≤ ' : definition.accumulates ? '' : '≥ ';
  return `${prefix}${formatKpiValue(target, definition.unit)}`;
};

// One KPI result: name, source, actual / target, progress, bullet bar, status, the server's explanation and actions.
// Used by My KPIs and Team. Everything shown (status, progress, explanation) was decided by the server.
const KpiRow = ({ row, onUpdate, showOwner = false, metricDescription, detailQuery = '' }) => {
  const { definition, owner } = row;
  const detailPath = `/kpis/${row.assignmentId}${detailQuery}`; // detailQuery lets Team / Reports add ?from= for the back link
  const notes = [];
  if (row.period.partial) notes.push(`Started ${formatIst(row.period.effectiveStart)}`);
  if (definition.pointInTime && row.state === 'closed' && row.closedAt) notes.push(`As of ${formatIst(row.closedAt, { time: true })}`);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-4">
        <div className="min-w-0 md:flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link to={detailPath} className="font-medium text-gray-900 hover:underline dark:text-white">{definition.name}</Link>
            {definition.teamOutcome && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-200">Team outcome</span>}
            {definition.isArchived && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">Archived</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <SourceTag definition={definition} description={metricDescription} lastUpdatedAt={row.lastUpdatedAt} lastUpdatedBy={row.lastUpdatedBy} stale={row.stale} />
            {showOwner && owner && <span className="text-xs text-gray-500 dark:text-gray-400">{owner.firstName} {owner.lastName}</span>}
          </div>
        </div>

        <div className="md:w-60 md:flex-shrink-0">
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
            <span className="text-gray-900 dark:text-white">
              <KpiValue value={row.actual} unit={definition.unit} className="font-semibold" />
              <span className="text-gray-500 dark:text-gray-400"> / {targetText(row)}</span>
            </span>
            {row.progressPct !== null && row.progressPct !== undefined && <span className="text-xs text-gray-500 dark:text-gray-400">{row.progressPct}%</span>}
          </div>
          <KpiBulletBar actual={row.actual} target={row.target} expected={row.expected} unit={definition.unit} direction={definition.direction} />
        </div>

        <div className="flex items-center justify-between gap-2 md:w-52 md:flex-shrink-0 md:justify-end">
          <div className="flex items-center gap-2">
            <KpiStatusPill status={row.status} />
            {row.points !== null && row.points !== undefined && (
              <span title={row.state === 'closed' ? 'Leaderboard points for this period' : 'Leaderboard points so far (provisional until the period ends)'}
                className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                {row.points} pts
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {row.canEdit && onUpdate && <button type="button" onClick={() => onUpdate(row)} className="btn btn-secondary !px-3 !py-1.5 text-sm">Update</button>}
            <Link to={detailPath} aria-label={`Open ${definition.name}`} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200">
              <ChevronRightIcon className="h-5 w-5" />
            </Link>
          </div>
        </div>
      </div>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
        {row.explanation}
        {notes.length > 0 && <span className="text-gray-400"> · {notes.join(' · ')}</span>}
      </p>
    </div>
  );
};

export default KpiRow;

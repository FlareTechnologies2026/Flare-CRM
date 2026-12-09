import React from 'react';
import { Card, CardBody, CardHeader } from '../common/Card';
import { formatINR } from './expenseUtils';

const barColor = { ok: 'bg-emerald-500', warning: 'bg-amber-500', reached: 'bg-red-500', not_configured: 'bg-slate-300 dark:bg-white/20' };

const stateText = {
  ok: { label: 'Configured', color: 'text-emerald-600 dark:text-emerald-400' },
  warning: { label: 'Near limit', color: 'text-amber-600 dark:text-amber-400' },
  reached: { label: 'Limit reached', color: 'text-red-700 dark:text-red-400' },
  not_configured: { label: 'Not configured', color: 'text-gray-500 dark:text-gray-400' }
};

export const StateChip = ({ state }) => {
  const s = stateText[state] || stateText.not_configured;
  return <span className={`text-sm font-medium ${s.color}`}>{s.label}</span>;
};

export const UsageBar = ({ row }) => {
  const pct = row.percentUsed == null ? 0 : Math.min(100, row.percentUsed);
  return (
    <div
      className="h-2 w-full rounded-full bg-ink-line/80 dark:bg-white/10 overflow-hidden"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={`${row.category} budget used`}
      aria-valuetext={row.limit == null ? 'No limit configured' : `${formatINR(row.spent)} of ${formatINR(row.limit)} used`}
    >
      <div className={`h-full ${barColor[row.state]}`} style={{ width: `${pct}%` }} />
    </div>
  );
};

// Compact "Category budgets" overview for the month, with the superadmin's edit shortcut.
const BudgetStrip = ({ budgets, isSuperadmin, onEditLimits }) => (
  <Card className="!rounded-md flex h-full flex-col">
    <CardHeader className="!px-5 border-b border-gray-200 dark:border-white/10">
      <h3 className="text-base font-semibold text-gray-900 dark:text-white">Category budgets</h3>
    </CardHeader>
    <CardBody className="!p-0 flex-1">
      {budgets.loading && !budgets.data && <p className="px-5 pb-5 text-sm text-gray-500" role="status">Loading budgets…</p>}
      {budgets.error && (
        <p className="px-5 pb-5 text-sm text-red-600 dark:text-red-400" role="alert">{budgets.error} <button type="button" className="underline" onClick={budgets.reload}>Retry</button></p>
      )}
      {budgets.data && (
        <div className="overflow-hidden">
          <ul className="-mt-px -ml-px grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
            {budgets.data.categories.map((row) => (
              <li key={row.category} className="space-y-2 border-l border-t border-gray-200 px-5 py-5 dark:border-white/10">
                <span className="block text-sm font-medium text-gray-900 dark:text-white">{row.category}</span>
                <UsageBar row={row} />
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {row.limit == null
                    ? `${formatINR(row.spent)} spent`
                    : `${formatINR(row.spent)} of ${formatINR(row.limit)}${row.overBy > 0 ? `, over by ${formatINR(row.overBy)}` : `, ${formatINR(row.remaining)} left`}`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </CardBody>
    {isSuperadmin && (
      <div className="flex justify-end border-t border-gray-200 px-5 py-3 dark:border-white/10">
        <button type="button" className="text-sm font-medium text-gray-900 underline-offset-4 hover:underline dark:text-white" onClick={onEditLimits}>Edit limits</button>
      </div>
    )}
  </Card>
);

export default BudgetStrip;

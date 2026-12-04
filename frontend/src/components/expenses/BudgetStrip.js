import React from 'react';
import { Card, CardBody, CardHeader } from '../common/Card';
import Badge from '../common/Badge';
import { BUDGET_STATE, formatINR } from './expenseUtils';

const barColor = { ok: 'bg-emerald-500', warning: 'bg-amber-500', reached: 'bg-red-500', not_configured: 'bg-slate-300 dark:bg-white/20' };

export const StateChip = ({ state }) => {
  const s = BUDGET_STATE[state] || BUDGET_STATE.not_configured;
  return <Badge variant={s.variant} size="sm"><span aria-hidden="true" className="mr-1">{s.mark}</span>{s.label}</Badge>;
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
  <Card>
    <CardHeader action={isSuperadmin && <button type="button" className="btn btn-secondary !py-1.5 !px-3" onClick={onEditLimits}>Edit limits</button>}>
      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Category budgets</h3>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {budgets.data ? `${budgets.data.month}. Each limit is shared by everyone.` : 'Shared monthly limits'}
      </p>
    </CardHeader>
    <CardBody className="!p-4">
      {budgets.loading && !budgets.data && <p className="text-sm text-gray-500" role="status">Loading budgets…</p>}
      {budgets.error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">{budgets.error} <button type="button" className="underline" onClick={budgets.reload}>Retry</button></p>
      )}
      {budgets.data && (
        <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-4">
          {budgets.data.categories.map((row) => (
            <li key={row.category} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-gray-900 dark:text-white">{row.category}</span>
                <StateChip state={row.state} />
              </div>
              <UsageBar row={row} />
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {row.limit == null
                  ? `${formatINR(row.spent)} spent. No limit set.`
                  : `${formatINR(row.spent)} of ${formatINR(row.limit)}${row.overBy > 0 ? `, over by ${formatINR(row.overBy)}` : `, ${formatINR(row.remaining)} left`}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </CardBody>
  </Card>
);

export default BudgetStrip;

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card } from '../common/Card';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell } from '../common/Table';
import ConfirmModal from './ConfirmModal';
import { StateChip, UsageBar } from './BudgetStrip';
import { expenseAPI } from '../../services/api';
import { errorMessage, formatINR, personName } from './expenseUtils';
import { formatDate } from '../../utils/dateUtils';

// Superadmin: set the shared monthly limit of every category. The server rejects everyone else.
const BudgetsTab = ({ budgets, onSaved }) => {
  const [draft, setDraft] = useState({});
  const [pending, setPending] = useState(null); // { row, value }
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (budgets.data) setDraft(Object.fromEntries(budgets.data.categories.map((r) => [r.category, r.limit == null ? '' : String(r.limit)])));
  }, [budgets.data]);

  const ask = (row) => {
    const value = parseFloat(draft[row.category]);
    if (Number.isNaN(value) || value < 0 || value > 100000000) { toast.error('Enter a limit of 0 or more'); return; }
    setPending({ row, value });
  };

  const save = async () => {
    setBusy(true);
    try {
      const res = await expenseAPI.setBudget(pending.row.category, { monthlyLimit: pending.value });
      toast.success(res.data.message || 'Limit saved');
      setPending(null);
      onSaved();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not save the limit'));
    } finally { setBusy(false); }
  };

  if (budgets.loading && !budgets.data) return <p className="text-sm text-gray-500" role="status">Loading budgets…</p>;
  if (budgets.error) return <p className="text-sm text-red-600 dark:text-red-400" role="alert">{budgets.error} <button type="button" className="underline" onClick={budgets.reload}>Retry</button></p>;

  const belowSpend = pending && pending.value < pending.row.spent;

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Each limit is the combined monthly spend of everyone in that category (IST calendar month). A category without a limit cannot take new expenses. A limit of 0 allows none.
      </p>
      <Card className="!rounded-md">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>Category</TableHeader>
              <TableHeader>Monthly limit (₹)</TableHeader>
              <TableHeader>Used in {budgets.data.month}</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Last changed</TableHeader>
              <TableHeader><span className="sr-only">Save</span></TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {budgets.data.categories.map((row) => {
              const changed = String(row.limit ?? '') !== (draft[row.category] ?? '');
              return (
                <TableRow key={row.category}>
                  <TableCell className="font-medium">{row.category}</TableCell>
                  <TableCell>
                    <label htmlFor={`limit-${row.category}`} className="sr-only">{row.category} monthly limit in rupees</label>
                    <input id={`limit-${row.category}`} type="number" min="0" max="100000000" step="0.01" value={draft[row.category] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [row.category]: e.target.value }))} placeholder="Not set" className="w-28 border-0 border-b border-slate-300 bg-transparent px-0 py-1 text-sm text-ink placeholder:text-slate-500 focus:border-ink focus:outline-none dark:border-white/30 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-white [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
                    {row.limitSource === 'default' && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Default, not yet saved</p>}
                  </TableCell>
                  <TableCell className="min-w-[200px]">
                    <div className="space-y-1">
                      <UsageBar row={row} />
                      <p className="text-xs text-gray-500 dark:text-gray-400">{formatINR(row.spent)}{row.limit != null ? ` of ${formatINR(row.limit)}` : ''}</p>
                    </div>
                  </TableCell>
                  <TableCell><StateChip state={row.state} /></TableCell>
                  <TableCell className="text-xs text-gray-500 dark:text-gray-400">
                    {row.updatedAt ? `${formatDate(row.updatedAt, 'MMM d, yyyy')}${row.updatedBy ? ` by ${personName(row.updatedBy)}` : ''}` : 'Never'}
                  </TableCell>
                  <TableCell>
                    <button type="button" className="text-sm font-semibold text-black hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40 dark:text-white" disabled={!changed || draft[row.category] === ''} onClick={() => ask(row)}>Save</button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <ConfirmModal isOpen={!!pending} title="Change monthly limit" confirmLabel="Save limit" busy={busy} onConfirm={save} onClose={() => setPending(null)}>
        {pending && (
          <>
            <p>
              {pending.row.category}: {pending.row.limit == null ? 'not configured' : formatINR(pending.row.limit)} → <strong>{formatINR(pending.value)}</strong> per month, shared by everyone.
            </p>
            {belowSpend && (
              <p className="text-amber-700 dark:text-amber-400">
                {formatINR(pending.row.spent)} has already been spent this month, which is more than the new limit. Existing expenses stay as they are; new ones will be refused until spending is back under the limit.
              </p>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400">The old and new values are recorded in the audit log.</p>
          </>
        )}
      </ConfirmModal>
    </div>
  );
};

export default BudgetsTab;

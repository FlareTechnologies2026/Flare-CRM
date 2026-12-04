import React, { useEffect, useState } from 'react';
import { ArrowDownTrayIcon, DocumentTextIcon, ExclamationTriangleIcon, EyeIcon, EyeSlashIcon, LockClosedIcon, MagnifyingGlassIcon, PencilIcon, TrashIcon, ArrowUturnLeftIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Card } from '../common/Card';
import Badge from '../common/Badge';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../common/Table';
import ConfirmModal from './ConfirmModal';
import ReceiptPreviewModal from './ReceiptPreviewModal';
import { expenseAPI } from '../../services/api';
import { formatDate } from '../../utils/dateUtils';
import { can, categoryColors, downloadBlob, errorMessage, formatINR, personName } from './expenseUtils';

const emptyFilters = { search: '', category: '', status: 'all', paidBy: '', startDate: '', endDate: '', hidden: 'exclude', sort: 'date_desc' };

const StatusChip = ({ expense }) => {
  if (expense.status !== 'settled') return <Badge variant="warning" size="sm">Outstanding</Badge>;
  const ref = expense.settlementId?.reference;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant="success" size="sm">{ref ? `Settled · ${ref}` : 'Settled (legacy)'}</Badge>
      {expense.hiddenAt && <Badge variant="gray" size="sm">Hidden</Badge>}
    </span>
  );
};

const ExpensesTab = ({ user, users, categories, refreshKey, onEdit, onChanged }) => {
  const isSuperadmin = user?.role === 'superadmin';
  const [filters, setFilters] = useState(emptyFilters);
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ rows: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 }, loading: true, error: null });
  const [receiptOf, setReceiptOf] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [reopening, setReopening] = useState(null);
  const [hiding, setHiding] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  // Search waits until typing pauses
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.search === searchText ? f : { ...f, search: searchText })), 350);
    return () => clearTimeout(t);
  }, [searchText]);
  useEffect(() => { setPage(1); }, [filters]);

  const params = () => Object.fromEntries(Object.entries({ ...filters, status: filters.status === 'all' ? '' : filters.status }).filter(([, v]) => v !== ''));

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    expenseAPI.getAll({ ...params(), page, limit: 20 })
      .then((res) => { if (!cancelled) setState({ rows: res.data.data, pagination: res.data.pagination, loading: false, error: null }); })
      .catch((e) => { if (!cancelled) setState((s) => ({ ...s, loading: false, error: errorMessage(e, 'Could not load expenses') })); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, page, refreshKey, reload]);

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = JSON.stringify(filters) !== JSON.stringify(emptyFilters);
  const refresh = () => { setReload((n) => n + 1); onChanged(); };

  const confirmDelete = async (reason) => {
    setBusy(true);
    try {
      await expenseAPI.delete(deleting._id, reason ? { reason } : {});
      toast.success('Expense deleted');
      setDeleting(null);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not delete the expense'));
      setDeleting(null);
      refresh();
    } finally { setBusy(false); }
  };

  const confirmReopen = async (reason) => {
    setBusy(true);
    try {
      await expenseAPI.reopen(reopening._id, { reason });
      toast.success('Expense reopened');
      setReopening(null);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not reopen the expense'));
    } finally { setBusy(false); }
  };

  const confirmHide = async (reason) => {
    setBusy(true);
    try {
      await expenseAPI.hideExpense(hiding._id, { reason });
      toast.success('Expense hidden from this list');
      setHiding(null);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not hide the expense'));
    } finally { setBusy(false); }
  };

  // Restoring is one click: it only makes the row visible again and never un-settles it.
  const restore = async (expense) => {
    try {
      await expenseAPI.restoreExpense(expense._id);
      toast.success('Expense restored. It is still settled.');
      refresh();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not restore the expense'));
    }
  };

  const exportCsv = async () => {
    try {
      const res = await expenseAPI.exportCsv(params());
      downloadBlob(res.data, 'expenses.csv');
    } catch (e) {
      toast.error('Could not export the expenses');
    }
  };

  const field = 'input !py-2 !text-sm';

  const receiptLink = (e) => (e.receipt?.hasReceipt ? (
    <button type="button" onClick={() => setReceiptOf(e)} className="inline-flex items-center gap-1 text-sm text-primary-700 hover:text-primary-900 dark:text-primary-300" aria-label={`View receipt for ${e.description}`}>
      <DocumentTextIcon className="h-4 w-4" aria-hidden="true" />View
    </button>
  ) : <span className="text-sm text-gray-400">No receipt</span>);

  const actions = (e) => (
    <div className="flex items-center gap-2">
      {e.access?.canEdit && (
        <button type="button" onClick={() => onEdit(e)} className="rounded-full p-1.5 text-slate-400 hover:bg-white hover:text-ink dark:hover:bg-white/10 dark:hover:text-white" aria-label={`Edit ${e.description}`} title="Edit">
          <PencilIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {e.access?.canDelete && (
        <button type="button" onClick={() => setDeleting(e)} className="p-1 text-gray-400 hover:text-red-600 dark:hover:text-red-400" aria-label={`Delete ${e.description}`} title="Delete">
          <TrashIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {!e.access?.canEdit && !e.access?.canDelete && e.access?.reason && (
        <span className="p-1 text-gray-300 dark:text-gray-600" title={e.access.reason}>
          <LockClosedIcon className="h-4 w-4" aria-hidden="true" /><span className="sr-only">{e.access.reason}</span>
        </span>
      )}
      {isSuperadmin && e.status === 'settled' && (
        <button type="button" onClick={() => setReopening(e)} className="p-1 text-gray-400 hover:text-amber-600 dark:hover:text-amber-400" aria-label={`Reopen ${e.description}`} title="Reopen (correction)">
          <ArrowUturnLeftIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {e.access?.canHide && (
        <button type="button" onClick={() => setHiding(e)} className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200" aria-label={`Hide ${e.description}`} title="Hide from this list (already settled)">
          <EyeSlashIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {e.access?.canRestore && (
        <button type="button" onClick={() => restore(e)} className="p-1 text-gray-400 hover:text-emerald-600 dark:hover:text-emerald-400" aria-label={`Restore ${e.description}`} title="Show in the list again">
          <EyeIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <Card>
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2">
            <label htmlFor="f-search" className="sr-only">Search expenses</label>
            <MagnifyingGlassIcon className="h-5 w-5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input id="f-search" type="search" value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search description or remarks" className={`${field} pl-10`} />
          </div>
          <div>
            <label htmlFor="f-category" className="sr-only">Category</label>
            <select id="f-category" value={filters.category} onChange={(e) => setFilter({ category: e.target.value })} className={field}>
              <option value="">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-status" className="sr-only">Status</label>
            <select id="f-status" value={filters.status} onChange={(e) => setFilter({ status: e.target.value })} className={field}>
              <option value="all">Any status</option>
              <option value="outstanding">Outstanding</option>
              <option value="settled">Settled</option>
            </select>
          </div>
          <div>
            <label htmlFor="f-person" className="sr-only">Employee</label>
            <select id="f-person" value={filters.paidBy} onChange={(e) => setFilter({ paidBy: e.target.value })} className={field}>
              <option value="">All employees</option>
              {users.map((p) => <option key={p._id} value={p._id}>{personName(p)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-from" className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">From</label>
            <input id="f-from" type="date" value={filters.startDate} onChange={(e) => setFilter({ startDate: e.target.value })} className={field} />
          </div>
          <div>
            <label htmlFor="f-to" className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">To (included)</label>
            <input id="f-to" type="date" value={filters.endDate} onChange={(e) => setFilter({ endDate: e.target.value })} className={field} />
          </div>
          {isSuperadmin && (
            <div>
              <label htmlFor="f-hidden" className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">Hidden settled expenses</label>
              <select id="f-hidden" value={filters.hidden} onChange={(e) => setFilter({ hidden: e.target.value })} className={field}>
                <option value="exclude">Leave out</option>
                <option value="include">Show too</option>
                <option value="only">Show only these</option>
              </select>
            </div>
          )}
          <div>
            <label htmlFor="f-sort" className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">Sort</label>
            <select id="f-sort" value={filters.sort} onChange={(e) => setFilter({ sort: e.target.value })} className={field}>
              <option value="date_desc">Newest first</option>
              <option value="date_asc">Oldest first</option>
              <option value="amount_desc">Highest amount</option>
              <option value="amount_asc">Lowest amount</option>
            </select>
          </div>
          <div className="flex items-end gap-2">
            {filtered && <button type="button" className="btn btn-ghost !py-2" onClick={() => { setSearchText(''); setFilters(emptyFilters); }}>Clear filters</button>}
            {can(user, 'reports.export') && (
              <button type="button" className="btn btn-secondary !py-2 inline-flex items-center" onClick={exportCsv}>
                <ArrowDownTrayIcon className="h-4 w-4 mr-1" aria-hidden="true" />Export CSV
              </button>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <div className="hidden md:block">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>Date</TableHeader>
              <TableHeader>Description</TableHeader>
              <TableHeader>Category</TableHeader>
              <TableHeader>Amount</TableHeader>
              <TableHeader>Paid by</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Receipt</TableHeader>
              <TableHeader><span className="sr-only">Actions</span></TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {state.loading && Array.from({ length: 5 }).map((_, i) => (
              <TableRow key={`sk-${i}`}>
                {Array.from({ length: 8 }).map((__, j) => (
                  <TableCell key={j}><div className="h-4 rounded-full bg-white/70 dark:bg-white/[0.06] animate-pulse" /></TableCell>
                ))}
              </TableRow>
            ))}
            {!state.loading && state.error && (
              <TableRow>
                <td colSpan={8} className="px-6 text-center py-8 text-sm">
                  <p className="text-red-600 dark:text-red-400 inline-flex items-center gap-2" role="alert">
                    <ExclamationTriangleIcon className="h-5 w-5" aria-hidden="true" />{state.error}
                  </p>
                  <div className="mt-3"><button type="button" className="btn btn-secondary" onClick={() => setReload((n) => n + 1)}>Try again</button></div>
                </td>
              </TableRow>
            )}
            {!state.loading && !state.error && state.rows.length === 0 && (
              <TableRow>
                <td colSpan={8} className="px-6 text-center py-10 text-sm text-gray-500 dark:text-gray-400">
                  {filtered ? 'No expenses match these filters.' : 'No expenses yet. Use “Add expense” to record the first one.'}
                </td>
              </TableRow>
            )}
            {!state.loading && !state.error && state.rows.map((e) => (
              <TableRow key={e._id}>
                <TableCell className="whitespace-nowrap">{formatDate(e.date, 'MMM d, yyyy')}</TableCell>
                <TableCell className="font-medium max-w-[220px] truncate" title={e.remarks ? `${e.description}. ${e.remarks}` : e.description}>{e.description}</TableCell>
                <TableCell>
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${categoryColors[e.category] || categoryColors.Miscellaneous}`}>{e.category}</span>
                </TableCell>
                <TableCell className="font-semibold">{formatINR(e.amount)}</TableCell>
                <TableCell>{personName(e.paidBy)}</TableCell>
                <TableCell><StatusChip expense={e} /></TableCell>
                <TableCell>{receiptLink(e)}</TableCell>
                <TableCell>{actions(e)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>

        {/* Phones: one card per expense, so amount, status and actions are never hidden behind a sideways scroll */}
        <div className="md:hidden divide-y divide-gray-200 dark:divide-gray-700">
          {state.loading && Array.from({ length: 3 }).map((_, i) => <div key={`m-sk-${i}`} className="p-4"><div className="h-12 rounded-2xl bg-white/70 dark:bg-white/[0.06] animate-pulse" /></div>)}
          {!state.loading && state.error && (
            <div className="p-6 text-center text-sm">
              <p className="text-red-600 dark:text-red-400" role="alert">{state.error}</p>
              <div className="mt-3"><button type="button" className="btn btn-secondary" onClick={() => setReload((n) => n + 1)}>Try again</button></div>
            </div>
          )}
          {!state.loading && !state.error && state.rows.length === 0 && (
            <p className="p-6 text-center text-sm text-gray-500 dark:text-gray-400">{filtered ? 'No expenses match these filters.' : 'No expenses yet. Use “Add expense” to record the first one.'}</p>
          )}
          {!state.loading && !state.error && state.rows.map((e) => (
            <div key={e._id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <p className="font-medium text-gray-900 dark:text-white break-words min-w-0">{e.description}</p>
                <p className="font-semibold text-gray-900 dark:text-white whitespace-nowrap">{formatINR(e.amount)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${categoryColors[e.category] || categoryColors.Miscellaneous}`}>{e.category}</span>
                <span>{formatDate(e.date, 'MMM d, yyyy')}</span>
                <span>· {personName(e.paidBy)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <StatusChip expense={e} />
                <div className="flex items-center gap-3">{receiptLink(e)}{actions(e)}</div>
              </div>
            </div>
          ))}
        </div>
        {state.pagination.totalPages > 1 && (
          <Pagination currentPage={state.pagination.page} totalPages={state.pagination.totalPages} totalItems={state.pagination.total} itemsPerPage={state.pagination.limit} onPageChange={setPage} />
        )}
      </Card>

      <ReceiptPreviewModal expense={receiptOf} onClose={() => setReceiptOf(null)} />

      <ConfirmModal isOpen={!!deleting} title="Delete expense" danger confirmLabel="Delete" busy={busy} reasonLabel="Reason (optional)" onConfirm={confirmDelete} onClose={() => setDeleting(null)}>
        {deleting && <p>Delete “{deleting.description}” ({formatINR(deleting.amount)})? It is removed from the list and from budgets and reports. The record and its receipt are kept for audit.</p>}
      </ConfirmModal>

      <ConfirmModal isOpen={!!hiding} title="Hide settled expense" confirmLabel="Hide" busy={busy} reasonLabel="Reason" reasonRequired onConfirm={confirmHide} onClose={() => setHiding(null)}>
        {hiding && (
          <>
            <p>“{hiding.description}” ({formatINR(hiding.amount)}) was already paid and settled{hiding.settlementId?.reference ? ` (${hiding.settlementId.reference})` : ' (legacy)'}.</p>
            <p>Hiding only removes it from this list. It stays settled, still counts toward the monthly category limit, stays in the Finance report and in the employee’s own list, and no one is emailed. You can bring it back with “Show too” or “Show only these” in the filters.</p>
          </>
        )}
      </ConfirmModal>

      <ConfirmModal isOpen={!!reopening} title="Reopen settled expense" confirmLabel="Reopen" busy={busy} reasonLabel="Reason for the correction" reasonRequired onConfirm={confirmReopen} onClose={() => setReopening(null)}>
        {reopening && <p>“{reopening.description}” ({formatINR(reopening.amount)}) will become outstanding again so it can be corrected. Who reopened it, when and why is recorded.</p>}
      </ConfirmModal>
    </div>
  );
};

export default ExpensesTab;

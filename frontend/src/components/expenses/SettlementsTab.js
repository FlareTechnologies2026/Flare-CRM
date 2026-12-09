import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '../common/Card';
import Badge from '../common/Badge';
import Modal from '../common/Modal';
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell, Pagination } from '../common/Table';
import ConfirmModal from './ConfirmModal';
import ReceiptPreviewModal from './ReceiptPreviewModal';
import SettlementDialog from './SettlementDialog';
import HideSettledDialog from './HideSettledDialog';
import { expenseAPI } from '../../services/api';
import { errorMessage, formatINR, personName } from './expenseUtils';
import { formatDate } from '../../utils/dateUtils';

const statusVariant = { completed: 'success', processing: 'warning', failed: 'danger', reopened: 'gray', sent: 'success', pending: 'gray', sending: 'warning', skipped: 'gray' };
const reportVariant = { sent: 'success', failed: 'danger', sending: 'warning' };

const NotifSummary = ({ counts }) => (
  <span className="flex flex-wrap gap-1">
    {Object.entries(counts || {}).map(([k, v]) => <Badge key={k} size="sm" variant={statusVariant[k] || 'gray'}>{v} {k}</Badge>)}
  </span>
);

// Last Finance report runs, and a manual send for recovery (it can never produce a second successful report).
const FinanceReportPanel = () => {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await expenseAPI.getFinanceReports();
      setState({ data: res.data.data, error: null, loading: false });
    } catch (e) { setState({ data: null, error: errorMessage(e, 'Could not load report status'), loading: false }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const send = async () => {
    setBusy(true);
    try {
      const res = await expenseAPI.sendFinanceReport();
      toast.success(res.data.data.status === 'sent' ? 'Finance report sent' : 'The report for that period was already sent');
    } catch (e) { toast.error(errorMessage(e, 'The Finance report could not be sent')); }
    setBusy(false); setConfirm(false); load();
  };

  const last = state.data?.runs?.[0];
  return (
    <Card className="!rounded-md">
      <CardHeader action={<button type="button" className="btn btn-secondary !py-1.5 !px-3" onClick={() => setConfirm(true)}>Send now</button>}>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
          Finance report <span className="font-normal text-gray-500 dark:text-gray-400">(Sent to {state.data?.recipient || 'Finance'} on the 1st and 16th (IST))</span>
        </h3>
      </CardHeader>
      <CardBody className="!p-4 text-sm">
        {state.loading && <p className="py-4 text-center text-gray-500" role="status">Loading…</p>}
        {state.error && <p className="py-4 text-center text-red-600 dark:text-red-400" role="alert">{state.error}</p>}
        {state.data && !last && <p className="py-4 text-center text-gray-500 dark:text-gray-400">No report has been sent yet.</p>}
        {last && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="text-gray-900 dark:text-white font-medium">{formatDate(last.periodStartKey, 'dd MMM')} to {formatDate(last.periodEndKey, 'dd MMM yyyy')}</span>
            <Badge size="sm" variant={reportVariant[last.status] || 'gray'}>{last.status === 'sent' ? 'Sent' : last.status === 'failed' ? 'Failed, will retry' : 'Sending'}</Badge>
            {last.sentAt && <span className="text-gray-500 dark:text-gray-400">{formatDate(last.sentAt, 'MMM d, yyyy h:mm a')}</span>}
            {last.status === 'sent' && <span className="text-gray-500 dark:text-gray-400">{last.expenseCount} expenses, {formatINR(last.grandTotal)}</span>}
            {last.error && <span className="text-red-600 dark:text-red-400">{last.error}</span>}
          </div>
        )}
      </CardBody>
      <ConfirmModal isOpen={confirm} title="Send the Finance report" confirmLabel="Send" busy={busy} onConfirm={send} onClose={() => setConfirm(false)}>
        <p>This sends the report for the most recent completed period to Finance, unless it has already been sent. It never sends a second copy.</p>
      </ConfirmModal>
    </Card>
  );
};

const SettlementDetail = ({ id, onClose, onChanged }) => {
  const [batch, setBatch] = useState(null);
  const [error, setError] = useState(null);
  const [receiptOf, setReceiptOf] = useState(null);
  const [reopen, setReopen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setBatch((await expenseAPI.getSettlement(id)).data.data); setError(null); }
    catch (e) { setError(errorMessage(e, 'Could not load this settlement')); }
  }, [id]);
  useEffect(() => { setBatch(null); if (id) load(); }, [id, load]);

  const run = async (fn, okMessage) => {
    setBusy(true);
    try { await fn(); toast.success(okMessage); await load(); onChanged(); }
    catch (e) { toast.error(errorMessage(e, 'That did not work')); }
    setBusy(false);
  };

  const needsRetry = batch && batch.status === 'completed' && batch.entries.some((e) => e.notification.status !== 'sent');

  return (
    <Modal isOpen={!!id} onClose={onClose} title={batch ? `Settlement ${batch.reference}` : 'Settlement'} size="xl">
      {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
      {!batch && !error && <p className="text-sm text-gray-500" role="status">Loading…</p>}
      {batch && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Badge variant={statusVariant[batch.status]}>{batch.status}</Badge>
            <span className="text-gray-700 dark:text-gray-300">{formatDate(batch.periodStartKey, 'dd MMM yyyy')} to {formatDate(batch.periodEndKey, 'dd MMM yyyy')}</span>
            <span className="font-medium text-gray-900 dark:text-white">{formatINR(batch.grandTotal)} · {batch.expenseCount} expenses</span>
            <span className="text-gray-500 dark:text-gray-400">by {personName(batch.settledBy)} on {formatDate(batch.settledAt, 'MMM d, yyyy h:mm a')}</span>
          </div>
          {batch.status === 'reopened' && <p className="text-sm text-amber-700 dark:text-amber-400">Reopened by {personName(batch.reopenedBy)} on {formatDate(batch.reopenedAt, 'MMM d, yyyy')}: {batch.reopenReason}</p>}
          {batch.status === 'failed' && <p className="text-sm text-red-600 dark:text-red-400">This settlement failed and nothing was settled. {batch.error}</p>}
          {batch.reopens?.length > 0 && <p className="text-xs text-gray-500 dark:text-gray-400">{batch.reopens.length} expense(s) from this batch were reopened individually.</p>}

          <div className="flex flex-wrap gap-2">
            {needsRetry && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => run(() => expenseAPI.retrySettlementEmails(id), 'Retried the failed emails')}>Retry failed emails</button>}
            {batch.status === 'processing' && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => run(() => expenseAPI.recoverSettlement(id), 'Settlement recovered')}>Recover stuck settlement</button>}
            {batch.status === 'completed' && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setReopen(true)}>Reopen settlement</button>}
          </div>

          <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
            {batch.entries.map((e) => (
              <div key={String(e.user?._id)} className="rounded-md border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-gray-900 dark:text-white">{personName(e.user)} <span className="text-gray-500 dark:text-gray-400 font-normal">· {formatINR(e.total)} · {e.count} expenses</span></p>
                  <span className="flex items-center gap-2 text-xs">
                    <Badge size="sm" variant={statusVariant[e.notification.status]}>Email {e.notification.status}</Badge>
                    {e.notification.attempts > 0 && <span className="text-gray-500 dark:text-gray-400">{e.notification.attempts} attempt{e.notification.attempts === 1 ? '' : 's'}</span>}
                  </span>
                </div>
                {e.notification.lastError && e.notification.status === 'failed' && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{e.notification.lastError}</p>}
                <ul className="mt-2 divide-y divide-gray-100 dark:divide-gray-700 text-sm">
                  {e.expenses.map((x) => (
                    <li key={x._id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-gray-700 dark:text-gray-300">{formatDate(x.date, 'MMM d')} · {x.category} · {x.description}</span>
                      <span className="flex items-center gap-3 flex-shrink-0">
                        {x.hiddenAt && <Badge size="sm" variant="gray">Hidden from list</Badge>}
                        <span className="font-medium">{formatINR(x.amount)}</span>
                        {x.receipt?.hasReceipt && <button type="button" className="text-primary-700 dark:text-primary-300 text-xs" onClick={() => setReceiptOf(x)}>Receipt</button>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
      <ReceiptPreviewModal expense={receiptOf} onClose={() => setReceiptOf(null)} />
      <ConfirmModal isOpen={reopen} title="Reopen settlement" danger confirmLabel="Reopen" busy={busy} reasonLabel="Reason" reasonRequired
        onConfirm={async (reason) => { await run(() => expenseAPI.reopenSettlement(id, { reason }), 'Settlement reopened'); setReopen(false); }} onClose={() => setReopen(false)}>
        <p>Every expense in this batch becomes outstanding again and can be corrected. The batch stays in the history, marked reopened, with your name and reason.</p>
      </ConfirmModal>
    </Modal>
  );
};

// Superadmin: settle a period, see past settlements, and watch the Finance report.
const SettlementsTab = ({ onChanged }) => {
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ rows: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 }, loading: true, error: null });
  const [dialog, setDialog] = useState(false);
  const [hideDialog, setHideDialog] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    expenseAPI.getSettlements({ page, limit: 20 })
      .then((res) => { if (!cancelled) setState({ rows: res.data.data, pagination: res.data.pagination, loading: false, error: null }); })
      .catch((e) => { if (!cancelled) setState((s) => ({ ...s, loading: false, error: errorMessage(e, 'Could not load settlements') })); });
    return () => { cancelled = true; };
  }, [page, reload]);

  const changed = () => { setReload((n) => n + 1); onChanged(); };

  return (
    <div className="space-y-4">
      <FinanceReportPanel />
      <Card className="!rounded-md">
        <CardHeader className="!px-5 border-b border-gray-200 dark:border-white/10"
          action={(
            <div className="flex flex-wrap items-center gap-x-5">
              <button type="button" className="btn btn-plain !py-1.5" onClick={() => setHideDialog(true)}>Hide settled expenses…</button>
              <button type="button" className="btn btn-plain !py-1.5 font-semibold" onClick={() => setDialog(true)}>Settle expenses…</button>
            </div>
          )}>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">Settlement history</h3>
        </CardHeader>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeader>Reference</TableHeader>
              <TableHeader>Period</TableHeader>
              <TableHeader>Total</TableHeader>
              <TableHeader>Employees</TableHeader>
              <TableHeader>Settled by</TableHeader>
              <TableHeader>Status</TableHeader>
              <TableHeader>Emails</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {state.loading && <tr><td colSpan={7} className="px-6 py-8 text-center text-sm text-gray-500" role="status">Loading…</td></tr>}
            {!state.loading && state.error && (
              <tr><td colSpan={7} className="px-6 py-8 text-center text-sm text-red-600 dark:text-red-400" role="alert">{state.error} <button type="button" className="underline" onClick={() => setReload((n) => n + 1)}>Try again</button></td></tr>
            )}
            {!state.loading && !state.error && state.rows.length === 0 && <tr><td colSpan={7} className="px-6 py-10 text-center text-sm text-gray-500 dark:text-gray-400">No settlements yet. Use “Settle expenses…” after dues have been paid.</td></tr>}
            {!state.loading && !state.error && state.rows.map((b) => (
              <TableRow key={b._id} onClick={() => setOpenId(b._id)}>
                <TableCell className="font-mono text-xs"><button type="button" className="text-primary-700 dark:text-primary-300 underline" onClick={(e) => { e.stopPropagation(); setOpenId(b._id); }}>{b.reference}</button></TableCell>
                <TableCell>{formatDate(b.periodStartKey, 'dd MMM')} to {formatDate(b.periodEndKey, 'dd MMM yyyy')}</TableCell>
                <TableCell className="font-semibold">{formatINR(b.grandTotal)}</TableCell>
                <TableCell>{b.employees}</TableCell>
                <TableCell>{personName(b.settledBy)}<span className="block text-xs text-gray-500 dark:text-gray-400">{formatDate(b.settledAt, 'MMM d, yyyy')}</span></TableCell>
                <TableCell><Badge size="sm" variant={statusVariant[b.status]}>{b.status}</Badge></TableCell>
                <TableCell><NotifSummary counts={b.notifications} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {state.pagination.totalPages > 1 && <Pagination currentPage={state.pagination.page} totalPages={state.pagination.totalPages} totalItems={state.pagination.total} itemsPerPage={state.pagination.limit} onPageChange={setPage} />}
      </Card>

      <SettlementDialog isOpen={dialog} onClose={() => setDialog(false)} onDone={changed} />
      <HideSettledDialog isOpen={hideDialog} onClose={() => setHideDialog(false)} onDone={changed} />
      <SettlementDetail id={openId} onClose={() => setOpenId(null)} onChanged={changed} />
    </div>
  );
};

export default SettlementsTab;

import React, { useRef, useState } from 'react';
import { CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import Badge from '../common/Badge';
import { expenseAPI } from '../../services/api';
import { errorMessage, formatINR, newToken } from './expenseUtils';
import { formatDate } from '../../utils/dateUtils';

const CONFIRM_WORD = 'SETTLE';
const notifVariant = { sent: 'success', failed: 'danger', pending: 'gray', sending: 'warning', skipped: 'gray' };

// Superadmin settlement: period -> preview -> confirm -> result. The server re-checks everything; the client sends only
// the period, the fingerprint it previewed and a one-per-attempt token.
const SettlementDialog = ({ isOpen, onClose, onDone }) => {
  const [step, setStep] = useState('period');
  const [range, setRange] = useState({ startDate: '', endDate: '' });
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [attested, setAttested] = useState(false);
  const [typed, setTyped] = useState('');
  const [hideAfter, setHideAfter] = useState(false);
  const [result, setResult] = useState(null);
  const token = useRef(null);

  const reset = () => { setStep('period'); setRange({ startDate: '', endDate: '' }); setPreview(null); setError(null); setAttested(false); setTyped(''); setHideAfter(false); setResult(null); token.current = null; };
  const close = () => { if (loading) return; const done = !!result; reset(); onClose(); if (done) onDone(); };

  const load = async () => {
    setLoading(true); setError(null); setAttested(false); setTyped('');
    try {
      const params = range.startDate && range.endDate ? range : {};
      const res = await expenseAPI.previewSettlement(params);
      setPreview(res.data.data);
      token.current = newToken();
      setStep('preview');
    } catch (e) {
      setError(errorMessage(e, 'Could not load the preview'));
    } finally { setLoading(false); }
  };

  const confirm = async () => {
    setLoading(true); setError(null);
    try {
      const res = await expenseAPI.executeSettlement({
        startDate: preview.period.startKey, endDate: preview.period.endKey, fingerprint: preview.fingerprint, token: token.current, attested: true, ...(hideAfter ? { hideAfter: true } : {})
      });
      setResult(res.data.data);
      setStep('result');
      toast.success(res.data.message);
    } catch (e) {
      const data = e.response?.data;
      setError(data?.message || 'Could not settle');
      if (data?.code === 'SETTLEMENT_CHANGED' || data?.code === 'SETTLEMENT_CONFLICT') setStep('changed');
    } finally { setLoading(false); }
  };

  const retryEmails = async () => {
    setLoading(true);
    try {
      const res = await expenseAPI.retrySettlementEmails(result.batch._id);
      setResult({ ...result, batch: res.data.data.batch, notifications: res.data.data.notifications });
      toast.success('Retried the failed emails');
    } catch (e) {
      toast.error(errorMessage(e, 'Could not retry the emails'));
    } finally { setLoading(false); }
  };

  const err = error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>;
  const period = preview && `${formatDate(preview.period.startKey, 'dd MMM yyyy')} to ${formatDate(preview.period.endKey, 'dd MMM yyyy')}`;

  return (
    <Modal isOpen={isOpen} onClose={close} title="Settle expenses" size="lg">
      {step === 'period' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Settling marks the outstanding expenses of a period as paid and emails each employee a confirmation. Nothing is deleted. Leave the dates empty to use the most recent completed period (1st to 15th, or 16th to month end).
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="s-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">From (optional)</label>
              <input id="s-from" type="date" className="input" value={range.startDate} onChange={(e) => setRange((r) => ({ ...r, startDate: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="s-to" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">To (optional)</label>
              <input id="s-to" type="date" className="input" value={range.endDate} onChange={(e) => setRange((r) => ({ ...r, endDate: e.target.value }))} />
            </div>
          </div>
          {err}
          <div className="flex justify-end gap-3">
            <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={load} disabled={loading || (!!range.startDate !== !!range.endDate)}>{loading ? 'Loading…' : 'Preview'}</button>
          </div>
        </div>
      )}

      {step === 'changed' && (
        <div className="space-y-4">
          <div className="flex gap-2 rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-900/20 p-3" role="alert">
            <ExclamationTriangleIcon className="h-5 w-5 text-amber-600 flex-shrink-0" aria-hidden="true" />
            <p className="text-sm text-amber-800 dark:text-amber-300">{error} Nothing was settled.</p>
          </div>
          <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={load} disabled={loading}>Review again</button></div>
        </div>
      )}

      {step === 'preview' && preview && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04] p-3 text-sm">
            <p className="font-medium text-gray-900 dark:text-white">{period}</p>
            <p className="text-gray-600 dark:text-gray-400">{preview.count} outstanding expense{preview.count === 1 ? '' : 's'}, total <strong>{formatINR(preview.grandTotal)}</strong></p>
          </div>
          {preview.count === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">There is nothing outstanding in this period.</p>
          ) : (
            <ul className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {preview.employees.map((e) => (
                <li key={e.user._id} className="rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04] p-3">
                  <div className="flex justify-between text-sm font-medium text-gray-900 dark:text-white">
                    <span>{e.user.name}{!e.user.hasEmail && <span className="ml-2 text-xs text-red-600 dark:text-red-400">no email on file</span>}</span>
                    <span>{formatINR(e.total)}</span>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{e.count} expense{e.count === 1 ? '' : 's'}: {e.categoryTotals.map((c) => `${c.category} ${formatINR(c.total)}`).join(', ')}</p>
                </li>
              ))}
            </ul>
          )}
          {(preview.excluded.outstandingBeforePeriod.count > 0 || preview.excluded.outstandingAfterPeriod.count > 0) && (
            <div className="text-xs text-gray-600 dark:text-gray-400 space-y-0.5">
              <p className="font-medium">Left out of this settlement</p>
              {preview.excluded.outstandingBeforePeriod.count > 0 && <p>{preview.excluded.outstandingBeforePeriod.count} outstanding before {formatDate(preview.period.startKey, 'dd MMM yyyy')} ({formatINR(preview.excluded.outstandingBeforePeriod.total)}). Settle an earlier period to include them.</p>}
              {preview.excluded.outstandingAfterPeriod.count > 0 && <p>{preview.excluded.outstandingAfterPeriod.count} dated after {formatDate(preview.period.endKey, 'dd MMM yyyy')} ({formatINR(preview.excluded.outstandingAfterPeriod.total)}).</p>}
            </div>
          )}
          <div className="flex justify-between gap-3">
            <button type="button" className="btn btn-secondary" onClick={() => setStep('period')}>Back</button>
            <button type="button" className="btn btn-primary" onClick={() => setStep('confirm')} disabled={preview.count === 0}>Continue</button>
          </div>
        </div>
      )}

      {step === 'confirm' && preview && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-900/20 p-3 text-sm text-amber-900 dark:text-amber-200">
            You are about to settle <strong>{preview.count}</strong> expense{preview.count === 1 ? '' : 's'} totalling <strong>{formatINR(preview.grandTotal)}</strong> for <strong>{period}</strong> across <strong>{preview.employees.length}</strong> employee{preview.employees.length === 1 ? '' : 's'}. Each will get a confirmation email.
          </div>
          <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" className="mt-1" checked={attested} onChange={(e) => setAttested(e.target.checked)} />
            I confirm these dues were actually paid.
          </label>
          <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" className="mt-1" checked={hideAfter} onChange={(e) => setHideAfter(e.target.checked)} />
            <span>Also hide these from the expense list once settled.<span className="block text-xs text-gray-500 dark:text-gray-400">Only tidies your list. Employees still see them, and limits and reports are unchanged. You can show them again from the filters.</span></span>
          </label>
          <div>
            <label htmlFor="s-type" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Type {CONFIRM_WORD} to confirm</label>
            <input id="s-type" type="text" autoComplete="off" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          {err}
          <div className="flex justify-between gap-3">
            <button type="button" className="btn btn-secondary" onClick={() => setStep('preview')} disabled={loading}>Back</button>
            <button type="button" className="btn btn-primary" onClick={confirm} disabled={loading || !attested || typed.trim().toUpperCase() !== CONFIRM_WORD}>{loading ? 'Settling…' : 'Settle expenses'}</button>
          </div>
        </div>
      )}

      {step === 'result' && result && (
        <div className="space-y-4">
          <div className="flex gap-2 items-start">
            <CheckCircleIcon className="h-6 w-6 text-emerald-600 flex-shrink-0" aria-hidden="true" />
            <div className="text-sm text-gray-800 dark:text-gray-200">
              <p className="font-medium">{result.replay ? 'This settlement was already recorded.' : 'Settled.'} Reference <span className="font-mono">{result.batch.reference}</span></p>
              <p>{result.batch.expenseCount} expense{result.batch.expenseCount === 1 ? '' : 's'}, {formatINR(result.batch.grandTotal)}</p>
            </div>
          </div>
          <ul className="space-y-1.5 text-sm">
            {result.batch.entries.map((e) => (
              <li key={String(e.user)} className="flex items-center justify-between gap-2">
                <span className="text-gray-700 dark:text-gray-300">{formatINR(e.total)} · {e.count} expense{e.count === 1 ? '' : 's'}</span>
                <Badge size="sm" variant={notifVariant[e.notification.status]}>Email {e.notification.status}</Badge>
              </li>
            ))}
          </ul>
          {result.batch.entries.some((e) => e.notification.status !== 'sent') && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-amber-50 dark:bg-amber-900/20 p-3">
              <p className="text-sm text-amber-800 dark:text-amber-300">Some emails did not go out. The settlement itself is recorded.</p>
              <button type="button" className="btn btn-secondary" onClick={retryEmails} disabled={loading}>{loading ? 'Retrying…' : 'Retry failed emails'}</button>
            </div>
          )}
          <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={close}>Done</button></div>
        </div>
      )}
    </Modal>
  );
};

export default SettlementDialog;

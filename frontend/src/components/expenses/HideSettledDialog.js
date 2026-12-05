import React, { useState } from 'react';
import { CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { expenseAPI } from '../../services/api';
import { errorMessage, formatINR } from './expenseUtils';
import { formatDate } from '../../utils/dateUtils';

// Superadmin housekeeping: tuck settled expenses away from the list, for a date range or all at once. Same steps as
// settling (range -> preview -> confirm), and the server re-checks the preview. It is a flag only: nothing is un-settled,
// deleted or emailed, and limits, the Finance report and employees' own lists are unchanged.
const HideSettledDialog = ({ isOpen, onClose, onDone }) => {
  const [step, setStep] = useState('range');
  const [range, setRange] = useState({ startDate: '', endDate: '' });
  const [preview, setPreview] = useState(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const reset = () => { setStep('range'); setRange({ startDate: '', endDate: '' }); setPreview(null); setReason(''); setError(null); setResult(null); };
  const close = () => { if (loading) return; const done = !!result; reset(); onClose(); if (done) onDone(); };
  const half = !!range.startDate !== !!range.endDate;

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const params = range.startDate && range.endDate ? range : {};
      setPreview((await expenseAPI.previewHide(params)).data.data);
      setStep('preview');
    } catch (e) {
      setError(errorMessage(e, 'Could not load the preview'));
    } finally { setLoading(false); }
  };

  const confirm = async () => {
    setLoading(true); setError(null);
    try {
      const body = { fingerprint: preview.fingerprint, reason: reason.trim() };
      if (preview.range) { body.startDate = preview.range.startKey; body.endDate = preview.range.endKey; }
      const res = await expenseAPI.hideExpenses(body);
      setResult(res.data.data);
      setStep('result');
      toast.success(res.data.message);
    } catch (e) {
      const data = e.response?.data;
      setError(data?.message || 'Could not hide the expenses');
      if (data?.code === 'HIDE_CHANGED' || data?.code === 'HIDE_CONFLICT') setStep('changed');
    } finally { setLoading(false); }
  };

  const err = error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>;
  const scope = preview && (preview.range ? `${formatDate(preview.range.startKey, 'dd MMM yyyy')} to ${formatDate(preview.range.endKey, 'dd MMM yyyy')}` : 'All dates');

  return (
    <Modal isOpen={isOpen} onClose={close} title="Hide settled expenses" size="lg">
      {step === 'range' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Take expenses that are already settled off your expense list, so you know they are done and don't need another look. This includes older ones settled before settlements were recorded. Nothing is deleted or un-settled, and no one is emailed. Leave the dates empty to include every settled expense.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="h-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">From (optional)</label>
              <input id="h-from" type="date" className="input" value={range.startDate} onChange={(e) => setRange((r) => ({ ...r, startDate: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="h-to" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">To (optional, included)</label>
              <input id="h-to" type="date" className="input" value={range.endDate} onChange={(e) => setRange((r) => ({ ...r, endDate: e.target.value }))} />
            </div>
          </div>
          {half && <p className="text-xs text-gray-500 dark:text-gray-400">Give both dates, or leave both empty.</p>}
          {err}
          <div className="flex justify-end gap-3">
            <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={load} disabled={loading || half}>{loading ? 'Loading…' : 'Preview'}</button>
          </div>
        </div>
      )}

      {step === 'changed' && (
        <div className="space-y-4">
          <div className="flex gap-2 rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-900/20 p-3" role="alert">
            <ExclamationTriangleIcon className="h-5 w-5 text-amber-600 flex-shrink-0" aria-hidden="true" />
            <p className="text-sm text-amber-800 dark:text-amber-300">{error} Nothing was hidden.</p>
          </div>
          <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={load} disabled={loading}>Review again</button></div>
        </div>
      )}

      {step === 'preview' && preview && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04] p-3 text-sm">
            <p className="font-medium text-gray-900 dark:text-white">{scope}</p>
            <p className="text-gray-600 dark:text-gray-400">
              {preview.count} settled expense{preview.count === 1 ? '' : 's'} to hide, total <strong>{formatINR(preview.total)}</strong>
            </p>
            {preview.count > 0 && (
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {preview.batchCount} from {preview.batchCount === 1 ? 'a settlement' : 'settlements'}, {preview.legacyCount} legacy (settled before settlements were recorded)
              </p>
            )}
          </div>
          {preview.count === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">There is nothing to hide in this range. Outstanding expenses can't be hidden, and already hidden ones are skipped.</p>
          ) : (
            <div>
              <label htmlFor="h-reason" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Reason <span className="text-red-500">*</span></label>
              <textarea id="h-reason" rows={2} maxLength={300} className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">At least 5 characters. Recorded in the audit log, once per expense.</p>
              <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">These were already paid. Hiding removes them from this list only. They still count toward the monthly category limits, stay in the Finance report and in each employee's own list, and you can show them again from the filters.</p>
            </div>
          )}
          {err}
          <div className="flex justify-between gap-3">
            <button type="button" className="btn btn-secondary" onClick={() => setStep('range')} disabled={loading}>Back</button>
            <button type="button" className="btn btn-primary" onClick={confirm} disabled={loading || preview.count === 0 || reason.trim().length < 5}>{loading ? 'Hiding…' : `Hide ${preview.count} expense${preview.count === 1 ? '' : 's'}`}</button>
          </div>
        </div>
      )}

      {step === 'result' && result && (
        <div className="space-y-4">
          <div className="flex gap-2 items-start">
            <CheckCircleIcon className="h-6 w-6 text-emerald-600 flex-shrink-0" aria-hidden="true" />
            <div className="text-sm text-gray-800 dark:text-gray-200">
              <p className="font-medium">Hidden {result.count} settled expense{result.count === 1 ? '' : 's'} ({formatINR(result.total)}).</p>
              <p className="text-gray-600 dark:text-gray-400">To see them again, use "Show too" or "Show only these" under Hidden settled expenses in the Expenses filters. Each can be restored there.</p>
            </div>
          </div>
          <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={close}>Done</button></div>
        </div>
      )}
    </Modal>
  );
};

export default HideSettledDialog;

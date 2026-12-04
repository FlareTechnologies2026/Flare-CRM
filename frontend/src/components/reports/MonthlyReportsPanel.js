import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowDownTrayIcon, EyeIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline';
import Modal from '../common/Modal';
import { monthlyReportAPI } from '../../services/api';
import { downloadBlob } from './reportUtils';
import { formatIst } from '../kpis/kpiStatus';

// Reports -> Monthly reports. The monthly job generates them once updates for a month are closed: a work report per
// client (a draft until someone with reports.send reviews and sends it to the client's primary contact) and a
// performance report per employee (emailed to them automatically; visible here with kpis.view_all).
const STATUS = {
  draft: { label: 'Draft', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200' },
  pending: { label: 'Waiting to send', cls: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200' },
  sending: { label: 'Sending…', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200' },
  sent: { label: 'Sent', cls: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200' },
  failed: { label: 'Failed', cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' },
  skipped: { label: 'Not emailed', cls: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200' }
};
const Pill = ({ status }) => {
  const s = STATUS[status] || { label: status, cls: STATUS.pending.cls };
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>;
};

const MonthlyReportsPanel = () => {
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null); // the client report about to be sent

  const load = () => {
    setError('');
    monthlyReportAPI.list(month ? { month } : undefined)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the monthly reports.'));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [month]);

  const pdf = async (r, inline) => {
    setBusy(`${r.id}:${inline ? 'view' : 'dl'}`);
    try {
      const res = await monthlyReportAPI.getPdf(r.id, inline);
      const blob = new Blob([res.data], { type: 'application/pdf' });
      if (inline) {
        const url = window.URL.createObjectURL(blob);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => window.URL.revokeObjectURL(url), 60000);
      } else {
        downloadBlob(blob, `${r.kind}-report-${r.monthKey}-${r.subjectName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`);
      }
    } catch (err) {
      toast.error('Could not open the report.');
    } finally { setBusy(''); }
  };

  const send = async () => {
    const r = confirm;
    setBusy(`${r.id}:send`);
    try {
      const res = await monthlyReportAPI.send(r.id);
      const out = res.data.data;
      if (out.status === 'sent') toast.success(`Sent to ${out.recipient}`);
      else toast.error(out.error ? `Not sent: ${out.error}` : 'The email could not be sent. Try again later.');
      setConfirm(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not send the report.');
      setConfirm(null);
      load();
    } finally { setBusy(''); }
  };

  const clients = (data?.reports || []).filter((r) => r.kind === 'client');
  const employees = (data?.reports || []).filter((r) => r.kind === 'employee');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-gray-500 dark:text-gray-400">
          Generated automatically once updates for a month are closed (about a week after it ends). Client reports wait here as drafts: preview them, then send them to the client&apos;s primary contact. Employee reports are emailed to each person.
        </p>
        {data && data.months.length > 0 && (
          <select aria-label="Month" className="input !w-auto" value={month || data.month || ''} onChange={(e) => setMonth(e.target.value)}>
            {data.months.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        )}
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">{error}</p>}
      {!data && !error && <div className="h-40 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" aria-hidden="true" />}
      {data && !data.month && (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">No monthly reports yet. The first ones appear about a week after the current month ends.</p>
      )}
      {data?.run && data.run.status !== 'done' && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          The monthly run for this month has not finished{data.run.error ? `: ${data.run.error}` : ''}. It is retried automatically every day.
        </p>
      )}

      {data?.month && (
        <section aria-labelledby="mr-clients">
          <h3 id="mr-clients" className="mb-2 text-lg font-semibold text-gray-900 dark:text-white">Client reports <span className="text-sm font-normal text-gray-500">({clients.length})</span></h3>
          {clients.length === 0 ? <p className="text-sm text-gray-500 dark:text-gray-400">No client had work or meetings this month.</p> : (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
              {clients.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-gray-900 dark:text-white">{r.subjectName} <Pill status={r.status} /></p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {r.summary.completed} tasks completed{r.summary.onTimeRate === null ? '' : ` · ${r.summary.onTimeRate}% on time`} · {r.summary.open} open · {r.summary.meetings} meetings
                      {r.status === 'sent' && ` · sent to ${r.recipient} by ${r.sentBy || 'the system'} on ${formatIst(r.sentAt, { year: true })}`}
                      {r.status === 'failed' && r.error && ` · ${r.error}`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-secondary !px-3 !py-1.5 text-sm" onClick={() => pdf(r, true)} disabled={Boolean(busy)}><EyeIcon className="mr-1 inline h-4 w-4" />Preview</button>
                    <button type="button" className="btn btn-secondary !px-3 !py-1.5 text-sm" onClick={() => pdf(r, false)} disabled={Boolean(busy)} aria-label={`Download ${r.subjectName} report`}><ArrowDownTrayIcon className="h-4 w-4" /></button>
                    {data.canSend && (r.status === 'draft' || r.status === 'failed') && (
                      <button type="button" className="btn btn-primary !px-3 !py-1.5 text-sm" onClick={() => setConfirm(r)} disabled={Boolean(busy)}><PaperAirplaneIcon className="mr-1 inline h-4 w-4" />Send</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data?.month && data.canSeeEmployees && (
        <section aria-labelledby="mr-employees">
          <h3 id="mr-employees" className="mb-2 text-lg font-semibold text-gray-900 dark:text-white">Employee reports <span className="text-sm font-normal text-gray-500">({employees.length})</span></h3>
          {employees.length === 0 ? <p className="text-sm text-gray-500 dark:text-gray-400">Nobody had KPI results this month.</p> : (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
              {employees.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-gray-900 dark:text-white">{r.subjectName} <Pill status={r.status} /></p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {r.summary.rank ? `#${r.summary.rank} of ${r.summary.totalRanked}` : 'Not ranked'} · score {r.summary.score ?? '—'}
                      {r.status === 'failed' && r.error && ` · ${r.error}`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-secondary !px-3 !py-1.5 text-sm" onClick={() => pdf(r, true)} disabled={Boolean(busy)}><EyeIcon className="mr-1 inline h-4 w-4" />Preview</button>
                    {data.canSend && (r.status === 'failed' || r.status === 'skipped') && (
                      <button type="button" className="btn btn-secondary !px-3 !py-1.5 text-sm" onClick={() => setConfirm(r)} disabled={Boolean(busy)}>Re-send</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Modal isOpen={Boolean(confirm)} onClose={busy ? () => {} : () => setConfirm(null)} title={confirm ? `Send the ${confirm.monthLabel} report` : ''} size="sm">
        {confirm && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {confirm.kind === 'client'
                ? <>This emails the work report for <strong>{confirm.subjectName}</strong> to the client&apos;s primary contact, with the account manager as reply-to. Preview it first: it can&apos;t be unsent.</>
                : <>This emails <strong>{confirm.subjectName}</strong> their performance report again.</>}
            </p>
            <div className="flex justify-end gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)} disabled={Boolean(busy)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={send} disabled={Boolean(busy)}>{busy ? 'Sending…' : 'Send'}</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default MonthlyReportsPanel;

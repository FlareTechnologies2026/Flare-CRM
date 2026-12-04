import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { kpiAPI } from '../../services/api';
import { formatIst } from './kpiStatus';

// Raise / promotion review recommendations (kpis.review). The system only flags sustained leaderboard results; the
// reviewer decides. The server refuses a decision about yourself and a flag someone else already decided.
const TYPE = {
  raise: { label: 'Raise review', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' },
  promotion: { label: 'Promotion review', cls: 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200' }
};
const STATUS = { open: 'Awaiting decision', deferred: 'Deferred', approved: 'Approved', declined: 'Declined' };
const DECISION_LABEL = { approved: 'Approve', declined: 'Decline', deferred: 'Defer' };
const name = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');

const ReviewFlagsPanel = ({ user }) => {
  const [status, setStatus] = useState('pending');
  const [flags, setFlags] = useState(null);
  const [error, setError] = useState('');
  const [deciding, setDeciding] = useState(null); // { flag, decision }
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const myId = String(user?._id || user?.id || '');

  const load = () => {
    setError('');
    kpiAPI.getReviewFlags({ status })
      .then((res) => setFlags(res.data.data))
      .catch((err) => setError(err.response?.data?.message || 'Could not load review recommendations.'));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [status]);

  const open = (flag, decision) => { setDeciding({ flag, decision }); setNote(''); setFormError(''); };
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      await kpiAPI.decideReviewFlag(deciding.flag.id, { decision: deciding.decision, note: note.trim() || undefined });
      toast.success(`${TYPE[deciding.flag.type].label} for ${name(deciding.flag.user)}: ${STATUS[deciding.decision].toLowerCase()}`);
      setDeciding(null);
      load();
    } catch (err) {
      setFormError(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not save the decision.');
    } finally { setSaving(false); }
  };

  return (
    <section aria-labelledby="rf-title" className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="rf-title" className="text-lg font-semibold text-gray-900 dark:text-white">Review recommendations</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">Raised from final monthly standings. A recommendation is evidence for a conversation, not a decision.</p>
        </div>
        <select aria-label="Show" className="input !w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="pending">Awaiting decision</option>
          <option value="decided">Decided</option>
          <option value="all">All</option>
        </select>
      </div>

      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {!flags && !error && <div className="mt-4 h-16 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-700" aria-hidden="true" />}
      {flags && flags.length === 0 && <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">Nothing here.</p>}

      {flags && flags.length > 0 && (
        <ul className="mt-4 divide-y divide-gray-100 dark:divide-gray-700">
          {flags.map((f) => {
            const pending = f.status === 'open' || f.status === 'deferred';
            const self = f.user._id === myId;
            return (
              <li key={f.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-gray-900 dark:text-white">{name(f.user)}</span>
                      {!f.user.isActive && <span className="text-xs text-gray-400">(inactive)</span>}
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TYPE[f.type].cls}`}>{TYPE[f.type].label}</span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">{STATUS[f.status]}</span>
                    </p>
                    <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">{f.criterion} · up to {f.monthLabel}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {f.evidence.map((e) => (
                        <span key={e.monthKey} className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                          {e.label}: #{e.rank} of {e.totalRanked} · {e.score}
                        </span>
                      ))}
                    </div>
                    {(f.decidedBy || f.note) && (
                      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
                        {f.decidedBy ? `${STATUS[f.status]} by ${name(f.decidedBy)} on ${formatIst(f.decidedAt, { year: true })}` : ''}
                        {f.note ? `${f.decidedBy ? ' · ' : ''}“${f.note}”` : ''}
                      </p>
                    )}
                  </div>
                  {pending && (
                    self ? <p className="text-xs text-gray-400">Someone else must decide this one.</p> : (
                      <div className="flex gap-2">
                        <button type="button" className="btn btn-primary !px-3 !py-1.5 text-sm" onClick={() => open(f, 'approved')}>Approve</button>
                        <button type="button" className="btn btn-secondary !px-3 !py-1.5 text-sm" onClick={() => open(f, 'declined')}>Decline</button>
                        {f.status !== 'deferred' && <button type="button" className="btn btn-secondary !px-3 !py-1.5 text-sm" onClick={() => open(f, 'deferred')}>Defer</button>}
                      </div>
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal isOpen={Boolean(deciding)} onClose={saving ? () => {} : () => setDeciding(null)} title={deciding ? `${DECISION_LABEL[deciding.decision]} · ${TYPE[deciding.flag.type].label} for ${name(deciding.flag.user)}` : ''} size="sm">
        {deciding && (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {deciding.decision === 'deferred' ? 'The recommendation stays open so it can be decided later.' : 'This records the decision. It is audit-logged and cannot be changed afterwards.'}
            </p>
            <div>
              <label htmlFor="rf-note" className="label">Note <span className="font-normal text-gray-400">(optional)</span></label>
              <textarea id="rf-note" className="input" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
              <p className="mt-0.5 text-right text-xs text-gray-400">{note.length}/500</p>
            </div>
            {formError && <p role="alert" className="text-sm text-red-600">{formError}</p>}
            <div className="flex justify-end gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
              <button type="button" className="btn btn-secondary" onClick={() => setDeciding(null)} disabled={saving}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : DECISION_LABEL[deciding.decision]}</button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
};

export default ReviewFlagsPanel;

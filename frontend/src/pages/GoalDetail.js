import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeftIcon } from '@heroicons/react/24/outline';
import { goalAPI } from '../services/api';
import { useJobRoles } from '../context/JobRolesContext';
import KpiStatusPill from '../components/kpis/KpiStatusPill';
import { formatKpiValue } from '../components/kpis/KpiValue';
import { FREQUENCY_LABEL, formatIst } from '../components/kpis/kpiStatus';
import GoalFormModal from '../components/goals/GoalFormModal';
import ConfirmModal from '../components/expenses/ConfirmModal';
import { CHECK_IN, CLOSED, goalState, Pill, personName } from '../components/goals/goalMeta';

const Panel = ({ title, action, children }) => (
  <section className="glass rounded-3xl p-5">
    {(title || action) && <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>{action}</div>}
    {children}
  </section>
);

// One goal: its linked KPIs (current results), check-ins, sub-goals; check in, close, edit or delete it.
const GoalDetail = () => {
  const { goalId } = useParams();
  const navigate = useNavigate();
  const { jobRoleLabel } = useJobRoles() || { jobRoleLabel: (k) => k };
  const [g, setG] = useState(null);
  const [error, setError] = useState('');
  const [checkIn, setCheckIn] = useState({ status: 'on_track', note: '' });
  const [closing, setClosing] = useState(null); // { status, note }
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(() => {
    goalAPI.get(goalId).then((res) => { setG(res.data.data); setError(''); })
      .catch((err) => setError(err.response?.status === 404 ? 'This goal does not exist.' : err.response?.data?.message || 'Could not load the goal.'));
  }, [goalId]);
  useEffect(load, [load]);

  const act = async (fn, ok) => {
    setBusy(true);
    try { const res = await fn(); if (res?.data?.data) setG(res.data.data); toast.success(ok); return true; } catch (err) {
      toast.error(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Something went wrong.');
      return false;
    } finally { setBusy(false); }
  };
  const postCheckIn = async (e) => {
    e.preventDefault();
    if (await act(() => goalAPI.checkIn(goalId, { status: checkIn.status, note: checkIn.note.trim() }), 'Check-in posted')) setCheckIn({ status: checkIn.status, note: '' });
  };
  const close = async (e) => {
    e.preventDefault();
    if (await act(() => goalAPI.close(goalId, { status: closing.status, note: closing.note.trim() }), 'Goal closed')) setClosing(null);
  };
  const remove = async () => {
    if (await act(() => goalAPI.remove(goalId), 'Goal deleted')) navigate('/kpis?tab=goals');
    else setConfirmDelete(false);
  };

  const back = <Link to="/kpis?tab=goals" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:underline dark:text-gray-400"><ArrowLeftIcon className="h-4 w-4" /> Goals</Link>;
  if (error) return <div className="space-y-4">{back}<p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-200">{error}</p></div>;
  if (!g) return <div className="h-40 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" aria-hidden="true" />;
  const active = g.status === 'active';

  return (
    <div className="space-y-5 pb-8">
      {back}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{g.title}</h1>
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">{g.level === 'company' ? 'Company goal' : `Team goal${g.jobRole ? ` · ${jobRoleLabel(g.jobRole)}` : ''}`}</span>
            <Pill meta={goalState(g)} />
            {g.checkInDue && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Check-in due</span>}
          </div>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Owner <strong>{personName(g.owner)}</strong> · {formatIst(g.startDate, { year: true })} – {formatIst(g.endDate, { year: true })}
            {g.parentGoal && <> · contributes to <Link className="text-primary-700 hover:underline dark:text-primary-300" to={`/kpis/goals/${g.parentGoal.id}`}>{g.parentGoal.title}</Link></>}
          </p>
          {g.description && <p className="mt-2 max-w-3xl text-sm text-gray-700 dark:text-gray-200">{g.description}</p>}
          {!active && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Closed as <strong>{CLOSED[g.status].label.toLowerCase()}</strong> by {personName(g.closedBy)} on {formatIst(g.closedAt, { year: true })}{g.closingNote ? `: “${g.closingNote}”` : ''}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {g.canManage && active && <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>Edit</button>}
          {g.canAct && active && <button type="button" className="btn btn-secondary" onClick={() => setClosing({ status: 'achieved', note: '' })}>Close goal</button>}
          {g.canManage && <button type="button" className="btn btn-secondary text-red-700" onClick={() => setConfirmDelete(true)} disabled={busy}>Delete</button>}
        </div>
      </header>

      {closing && (
        <Panel title="Close this goal">
          <form onSubmit={close} className="space-y-3">
            <div className="flex flex-wrap gap-4">
              {Object.entries(CLOSED).map(([k, m]) => (
                <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" name="close" checked={closing.status === k} onChange={() => setClosing({ ...closing, status: k })} /> {m.label}</label>
              ))}
            </div>
            <label htmlFor="close-note" className="label">Retrospective <span className="font-normal text-gray-400">(optional)</span></label>
            <textarea id="close-note" className="input" rows={3} maxLength={1000} value={closing.note} onChange={(e) => setClosing({ ...closing, note: e.target.value })} placeholder="What worked, what didn't, what we'd do differently" />
            <div className="flex justify-end gap-2"><button type="button" className="btn btn-secondary" onClick={() => setClosing(null)}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy}>Close goal</button></div>
          </form>
        </Panel>
      )}

      <Panel title="Linked KPIs" action={<span className="text-sm text-gray-500 dark:text-gray-400">{g.rollup.progressPct === null ? 'Nothing to judge yet' : `${g.rollup.good} of ${g.rollup.good + g.rollup.below} results on target (${g.rollup.progressPct}%)`}</span>}>
        {g.kpiDetails.length === 0 ? <p className="text-sm text-gray-500">No KPIs are linked yet.{g.canManage ? ' Edit the goal to link some.' : ''}</p> : (
          <div className="space-y-4">
            {g.kpiDetails.map((k) => (
              <div key={k.id}>
                <p className="text-sm font-medium text-gray-900 dark:text-white">{k.name} <span className="text-xs font-normal text-gray-500">{FREQUENCY_LABEL[k.frequency] || ''} · {k.good} on target, {k.below} below, {k.awaiting} awaiting{k.isArchived ? ' · archived' : ''}</span></p>
                {k.people.length > 0 && (
                  <ul className="mt-1 divide-y divide-gray-100 rounded-lg border border-gray-100 text-sm dark:divide-gray-700 dark:border-gray-700">
                    {k.people.map((p) => (
                      <li key={p.assignmentId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                        <Link to={`/kpis/${p.assignmentId}`} className="text-gray-800 hover:underline dark:text-gray-200">{personName(p.owner)}</Link>
                        <span className="flex items-center gap-3 text-gray-600 dark:text-gray-300">{formatKpiValue(p.actual, k.unit)} / {p.target === null ? 'no target' : formatKpiValue(p.target, k.unit)} <KpiStatusPill status={p.status} /></span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      {g.children.length > 0 && (
        <Panel title="Sub-goals">
          <ul className="space-y-1 text-sm">
            {g.children.map((c) => <li key={c.id}><Link to={`/kpis/goals/${c.id}`} className="text-primary-700 hover:underline dark:text-primary-300">{c.title}</Link> <span className="text-gray-500">· {personName(c.owner)} · {c.status}</span></li>)}
          </ul>
        </Panel>
      )}

      <Panel title="Check-ins">
        {g.canAct && active && (
          <form onSubmit={postCheckIn} className="mb-4 space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
            <div className="flex flex-wrap gap-4">
              {Object.entries(CHECK_IN).map(([k, m]) => (
                <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" name="checkin" checked={checkIn.status === k} onChange={() => setCheckIn({ ...checkIn, status: k })} /> {m.label}</label>
              ))}
            </div>
            <label htmlFor="ci-note" className="sr-only">How is it going?</label>
            <textarea id="ci-note" className="input" rows={3} maxLength={2000} value={checkIn.note} onChange={(e) => setCheckIn({ ...checkIn, note: e.target.value })} placeholder="How is it going? What changed since the last check-in, and what's next?" />
            <div className="flex justify-end"><button type="submit" className="btn btn-primary" disabled={busy || !checkIn.note.trim()}>Post check-in</button></div>
          </form>
        )}
        {g.checkIns.length === 0 ? <p className="text-sm text-gray-500">No check-ins yet.</p> : (
          <ol className="space-y-3">
            {g.checkIns.map((c) => (
              <li key={c.id} className="rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
                <p className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400"><Pill meta={CHECK_IN[c.status]} /> {personName(c.author)} · {formatIst(c.at, { time: true, year: true })}</p>
                <p className="mt-1 whitespace-pre-line text-sm text-gray-800 dark:text-gray-100">{c.note}</p>
              </li>
            ))}
          </ol>
        )}
      </Panel>

      <GoalFormModal isOpen={editing} goal={g} onClose={() => setEditing(false)} onSaved={(saved) => { setEditing(false); setG(saved); }} />
      <ConfirmModal isOpen={confirmDelete} title="Delete this goal?" confirmLabel="Delete goal" danger busy={busy} onConfirm={remove} onClose={() => setConfirmDelete(false)}>
        <p>&ldquo;{g.title}&rdquo; and its check-ins will be deleted. This cannot be undone.</p>
      </ConfirmModal>
    </div>
  );
};

export default GoalDetail;

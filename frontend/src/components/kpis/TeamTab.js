import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { kpiAPI } from '../../services/api';
import { JOB_ROLES, jobRoleLabel } from '../../utils/jobRoles';
import PeriodPicker from './PeriodPicker';
import KpiRow from './KpiRow';
import KpiUpdateModal from './KpiUpdateModal';
import useKpiMeta from './useKpiMeta';
import { isAtRisk, isAttention, isAwaiting, isGood, isOffTrack } from './kpiStatus';

const STATUS_FILTERS = [['all', 'All'], ['attention', 'Needs attention'], ['awaiting', 'Awaiting update']];
const roleOrder = (role) => { const i = JOB_ROLES.findIndex((r) => r.key === role); return i < 0 ? 99 : i; };
const ownerName = (o) => (o ? `${o.firstName} ${o.lastName}`.trim() : 'Deleted user');

// "3 on track · 1 at risk": counts of statuses only. There is deliberately no score and no ranking.
const countsLine = (rows) => {
  const parts = [
    [rows.filter(isGood).length, 'on track'],
    [rows.filter(isAtRisk).length, 'at risk'],
    [rows.filter(isOffTrack).length, 'off track'],
    [rows.filter(isAwaiting).length, 'awaiting update'],
  ].filter(([n]) => n > 0).map(([n, l]) => `${n} ${l}`);
  return parts.join(' · ') || `${rows.length} tracked`;
};

// Everyone's KPI results for one period, grouped by person. Needs-attention groups open by default.
const TeamTab = () => {
  const [frequency, setFrequency] = useState('monthly');
  const [date, setDate] = useState(() => new Date());
  const [jobRole, setJobRole] = useState('');
  const [owner, setOwner] = useState('');
  const [definition, setDefinition] = useState('');
  const [status, setStatus] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [expanded, setExpanded] = useState({});
  const [updating, setUpdating] = useState(null);
  const people = useRef(new Map());
  const kpis = useRef(new Map());
  const { metric } = useKpiMeta();

  useEffect(() => {
    let cancelled = false;
    if (!data) setLoading(true);
    setError('');
    const params = { frequency, date: date.toISOString() };
    if (jobRole) params.jobRole = jobRole;
    if (owner) params.owner = owner;
    if (definition) params.definition = definition;
    if (status !== 'all') params.status = status;
    kpiAPI.getResults(params)
      .then((res) => {
        if (cancelled) return;
        res.data.data.rows.forEach((r) => {
          if (r.owner && r.owner._id) people.current.set(r.owner._id, r.owner);
          kpis.current.set(r.definition._id, r.definition.name);
        });
        setData(res.data.data);
      })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Could not load the team’s KPIs.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frequency, date, jobRole, owner, definition, status, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const onSaved = (saved) => {
    setData((d) => (d ? { ...d, rows: d.rows.map((r) => (r.id === saved.id ? saved : r)) } : d));
    reload();
  };

  const groups = useMemo(() => {
    const m = new Map();
    (data?.rows || []).forEach((r) => {
      const id = r.owner && r.owner._id ? r.owner._id : 'deleted';
      if (!m.has(id)) m.set(id, { id, owner: r.owner, rows: [] });
      m.get(id).rows.push(r);
    });
    return [...m.values()].sort((a, b) => roleOrder(a.owner?.jobRole) - roleOrder(b.owner?.jobRole) || ownerName(a.owner).localeCompare(ownerName(b.owner)));
  }, [data]);

  const isOpen = (g) => (expanded[g.id] !== undefined ? expanded[g.id] : g.rows.some((r) => isAttention(r) || isAwaiting(r)));
  const period = data?.period;
  const select = 'input !py-2 text-sm';

  return (
    <div className="space-y-5">
      <PeriodPicker
        frequency={frequency}
        onFrequencyChange={setFrequency}
        period={period}
        isCurrent={Boolean(data?.progress?.isCurrent)}
        onPrev={() => period && setDate(new Date(new Date(period.start).getTime() - 1))}
        onNext={() => period && setDate(new Date(period.end))}
        onCurrent={() => setDate(new Date())}
        frequencies={['weekly', 'monthly', 'quarterly']}
      />

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="tt-role" className="label">Job role</label>
          <select id="tt-role" className={select} value={jobRole} onChange={(e) => { setJobRole(e.target.value); setOwner(''); }}>
            <option value="">All roles</option>
            {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="tt-person" className="label">Person</label>
          <select id="tt-person" className={select} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Everyone</option>
            {[...people.current.values()].filter((p) => !jobRole || p.jobRole === jobRole).sort((a, b) => ownerName(a).localeCompare(ownerName(b))).map((p) => <option key={p._id} value={p._id}>{ownerName(p)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="tt-kpi" className="label">KPI</label>
          <select id="tt-kpi" className={select} value={definition} onChange={(e) => setDefinition(e.target.value)}>
            <option value="">All KPIs</option>
            {[...kpis.current.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div role="group" aria-label="Status filter" className="inline-flex rounded-xl bg-gray-100 p-0.5 dark:bg-gray-700">
          {STATUS_FILTERS.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={status === v} onClick={() => setStatus(v)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${status === v ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-800 dark:text-white' : 'text-gray-600 dark:text-gray-300'}`}>{l}</button>
          ))}
        </div>
      </div>

      {data && (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Active KPIs <strong>{data.summary.active}</strong> · On track / achieved <strong>{data.summary.good}</strong> · Needs attention <strong>{data.summary.attention}</strong> · Awaiting update <strong>{data.summary.awaiting}</strong>
        </p>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">
          {error} <button type="button" onClick={reload} className="font-medium underline">Retry</button>
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-3" aria-hidden="true">{[0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />)}</div>
      ) : data && groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 p-10 text-center dark:border-gray-600">
          <p className="font-medium text-gray-900 dark:text-white">No KPI results for this selection.</p>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Try another period or filter, or add KPIs in the Library tab.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => {
            const open = isOpen(g);
            return (
              <section key={g.id} className="rounded-2xl border border-gray-200 bg-gray-50/60 dark:border-gray-700 dark:bg-gray-900/30">
                <button type="button" onClick={() => setExpanded((x) => ({ ...x, [g.id]: !open }))} aria-expanded={open}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
                  <span className="flex min-w-0 items-center gap-2">
                    {open ? <ChevronDownIcon className="h-4 w-4 flex-shrink-0 text-gray-500" /> : <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-gray-500" />}
                    <span className="truncate font-semibold text-gray-900 dark:text-white">{ownerName(g.owner)}</span>
                    {g.owner?.jobRole && <span className="truncate text-sm text-gray-500 dark:text-gray-400">· {jobRoleLabel(g.owner.jobRole)}</span>}
                  </span>
                  <span className="flex-shrink-0 text-xs text-gray-500 dark:text-gray-400">{countsLine(g.rows)}</span>
                </button>
                {open && (
                  <div className="space-y-3 px-3 pb-3">
                    {g.rows.map((r) => <KpiRow key={r.id} row={r} onUpdate={setUpdating} metricDescription={metric(r.definition.metricKey)?.description} />)}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {updating && <KpiUpdateModal isOpen row={updating} onClose={() => setUpdating(null)} onSaved={onSaved} />}
    </div>
  );
};

export default TeamTab;

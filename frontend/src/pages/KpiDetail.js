import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon } from '@heroicons/react/24/outline';
import { Chart as ChartJS, CategoryScale, LinearScale, BarController, BarElement, LineController, PointElement, LineElement, Tooltip, Legend } from 'chart.js';
import { Chart } from 'react-chartjs-2';
import toast from 'react-hot-toast';
import { kpiAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useJobRoles } from '../context/JobRolesContext';
import KpiStatusPill from '../components/kpis/KpiStatusPill';
import KpiValue, { formatKpiValue } from '../components/kpis/KpiValue';
import KpiBulletBar from '../components/kpis/KpiBulletBar';
import RetrospectiveBox from '../components/kpis/RetrospectiveBox';
import KpiEvents, { eventMarkersPlugin } from '../components/kpis/KpiEvents';
import { accentColor } from '../components/ui/accent';
import SourceTag, { TrelloTag } from '../components/kpis/SourceTag';
import KpiUpdateModal from '../components/kpis/KpiUpdateModal';
import useKpiMeta from '../components/kpis/useKpiMeta';
import { FREQUENCY_LABEL, UNIT_ADORNMENT, formatIst } from '../components/kpis/kpiStatus';
import { backTarget } from '../utils/backLink';

ChartJS.register(CategoryScale, LinearScale, BarController, BarElement, LineController, PointElement, LineElement, Tooltip, Legend);

const Panel = ({ title, children, action }) => (
  <section className="glass rounded-3xl p-5">
    {(title || action) && (
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h2>
        {action}
      </div>
    )}
    {children}
  </section>
);

// What the auto metric counted in the selected period (capped at 200 rows by the server)
const SourceRecords = ({ records }) => {
  if (!records) return null;
  const { type, rows } = records;
  if (records.note) return <p className="py-4 text-center text-sm text-gray-500">{records.note}</p>;
  if (rows.length === 0) return <p className="py-4 text-center text-sm text-gray-500">Nothing counted in this period.</p>;
  const th = 'px-3 py-2 text-left text-xs uppercase tracking-wider text-gray-500 dark:text-gray-400';
  const td = 'px-3 py-2 text-sm text-gray-700 dark:text-gray-200';
  const wrap = (head, body) => (
    <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
      <table className="w-full"><thead className="bg-gray-50 dark:bg-gray-700/50"><tr>{head}</tr></thead><tbody className="divide-y divide-gray-100 dark:divide-gray-700">{body}</tbody></table>
    </div>
  );
  if (type === 'cards') {
    return wrap(
      ['Card', 'Board', 'Due date', 'Done', 'On time'].map((h) => <th key={h} className={th}>{h}</th>),
      rows.map((r, i) => (
        <tr key={i}>
          <td className={td}>{r.title}{r.source === 'trello' && <> <TrelloTag url={r.url} /></>}</td><td className={td}>{r.board || '—'}</td>
          <td className={td}>{r.deadline ? formatIst(r.deadline, { time: true }) : '—'}</td>
          <td className={td}>{r.doneAt ? formatIst(r.doneAt, { time: true }) : '—'}</td>
          <td className={td}>{r.onTime === null || r.onTime === undefined ? (r.doneAt ? 'No deadline' : 'Overdue') : r.onTime ? 'Yes' : 'No'}</td>
        </tr>
      ))
    );
  }
  if (type === 'projects') {
    return wrap(['Project (retired metric)', 'Completed'].map((h) => <th key={h} className={th}>{h}</th>), rows.map((r, i) => <tr key={i}><td className={td}>{r.name}</td><td className={td}>{formatIst(r.completedAt, { year: true })}</td></tr>));
  }
  if (type === 'project_health') {
    return wrap(['Project (retired metric)', 'Deadline health'].map((h) => <th key={h} className={th}>{h}</th>), rows.map((r, i) => <tr key={i}><td className={td}>{r.name}</td><td className={td}>{formatKpiValue(r.health, 'percent')}</td></tr>));
  }
  if (type === 'leads_by_source') {
    return wrap(['Lead source', 'New leads'].map((h) => <th key={h} className={th}>{h}</th>), rows.map((r, i) => <tr key={i}><td className={`${td} capitalize`}>{String(r.source).replace(/_/g, ' ')}</td><td className={td}>{r.count}</td></tr>));
  }
  return null;
};

const KpiDetail = () => {
  const { jobRoleLabel } = useJobRoles();
  const { assignmentId } = useParams();
  const { user } = useAuth();
  const { isDarkMode } = useTheme();
  const isManager = user?.role === 'superadmin' || (user?.permissions || []).includes('kpis.manage');
  const { metric } = useKpiMeta();

  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // The selected period lives in the URL (?period=) so a link from Team or Reports opens the right one; ?from= is the
  // page to go back to. Both survive a refresh.
  const [searchParams, setSearchParams] = useSearchParams();
  const period = searchParams.get('period');
  const setPeriod = useCallback((key) => setSearchParams((prev) => { const next = new URLSearchParams(prev); next.set('period', key); return next; }, { replace: true }), [setSearchParams]);
  const back = backTarget(searchParams.get('from'));
  const [tick, setTick] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [targetDraft, setTargetDraft] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setError('');
    kpiAPI.getAssignment(assignmentId, { history: 12, ...(period ? { period } : {}) })
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.status === 403 ? 'You can only open your own KPIs.' : err.response?.data?.message || 'Could not load this KPI.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [assignmentId, period, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  const chart = useMemo(() => {
    if (!data) return null;
    const hist = [...data.history].reverse();
    // each event sits at the period it falls in
    const markers = (data.events || []).map((ev) => {
      const d = new Date(ev.date);
      return { index: hist.findIndex((h) => new Date(h.period.start) <= d && d < new Date(h.period.end)), label: ev.title };
    }).filter((m) => m.index >= 0);
    return {
      data: {
        labels: hist.map((h) => h.period.label),
        datasets: [
          { type: 'bar', label: 'Actual', data: hist.map((h) => h.actual), backgroundColor: accentColor(0.85), hoverBackgroundColor: accentColor(1), borderRadius: 10, maxBarThickness: 44, order: 2 },
          { type: 'line', label: 'Target', data: hist.map((h) => h.target), borderColor: isDarkMode ? '#e5e7eb' : '#111827', backgroundColor: isDarkMode ? '#e5e7eb' : '#111827', borderWidth: 2, pointRadius: 3, stepped: true, spanGaps: true, order: 1 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { color: isDarkMode ? '#d1d5db' : '#374151' } }, eventMarkers: { markers, color: isDarkMode ? '#fbbf24' : '#b45309' } },
        scales: {
          x: { ticks: { color: isDarkMode ? '#9ca3af' : '#6b7280', maxRotation: 45 }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: isDarkMode ? '#9ca3af' : '#6b7280' }, grid: { color: isDarkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)' } },
        },
      },
    };
  }, [data, isDarkMode]);

  if (loading && !data) {
    return <div className="space-y-4" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="h-32 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" />)}</div>;
  }
  if (error && !data) {
    return (
      <div className="space-y-4">
        <Link to={back.to} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:underline"><ArrowLeftIcon className="h-4 w-4" /> {back.label}</Link>
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">
          {error} <button type="button" onClick={reload} className="font-medium underline">Retry</button>
        </div>
      </div>
    );
  }

  const { assignment, definition, selected, current, history, entries, sourceRecords } = data;
  const owner = assignment.owner;
  const isCurrent = selected && current && selected.id === current.id;
  const adorn = UNIT_ADORNMENT[definition.unit];
  const description = metric(definition.metricKey)?.description;

  const saveTarget = async () => {
    const n = targetDraft === '' ? null : Number(targetDraft);
    if (n !== null && !Number.isFinite(n)) { toast.error('The target must be a number.'); return; }
    try {
      await kpiAPI.updateAssignment(assignment.id, { target: n });
      toast.success('Target saved for the current and later periods');
      setTargetDraft(null);
      reload();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save the target.'); }
  };

  return (
    <div className="space-y-5 pb-8">
      <Link to={back.to} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:underline dark:text-gray-400"><ArrowLeftIcon className="h-4 w-4" /> {back.label}</Link>

      <header>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{definition.name}</h1>
          <SourceTag definition={definition} description={description} showUpdated={false} />
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">{FREQUENCY_LABEL[definition.frequency]}</span>
          {definition.jobRole && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">{jobRoleLabel(definition.jobRole)}</span>}
          {definition.teamOutcome && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-200">Team outcome</span>}
          {definition.isArchived && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">Archived</span>}
        </div>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Owner: <strong>{owner ? `${owner.firstName} ${owner.lastName}` : 'Unavailable'}</strong>{!assignment.isActive && <span className="text-gray-400"> · assignment ended {formatIst(assignment.endedAt, { year: true })}</span>}</p>
        <p className="mt-2 max-w-3xl text-sm text-gray-700 dark:text-gray-200"><span className="font-medium">Why it matters:</span> {definition.description}</p>
      </header>

      {selected ? (
        <Panel
          title={`${isCurrent ? 'Current period' : 'Selected period'} · ${selected.period.label}${selected.state === 'open' ? ' (open)' : ' (closed)'}`}
          action={selected.canEdit && <button type="button" className="btn btn-primary !py-1.5 text-sm" onClick={() => setUpdating(true)}>Update</button>}
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-8">
            <div>
              <p className="text-4xl font-bold text-gray-900 dark:text-white"><KpiValue value={selected.actual} unit={definition.unit} /></p>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {selected.target === null ? 'No target set' : <>of target <KpiValue value={selected.target} unit={definition.unit} /></>}
                {selected.progressPct !== null && ` · ${selected.progressPct}%`}
              </p>
            </div>
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-3">
                <KpiStatusPill status={selected.status} />
                {selected.expected !== null && selected.expected !== undefined && <span className="text-xs text-gray-500 dark:text-gray-400">Expected by today: <KpiValue value={selected.expected} unit={definition.unit} /></span>}
              </div>
              <KpiBulletBar actual={selected.actual} target={selected.target} expected={selected.expected} unit={definition.unit} direction={definition.direction} />
            </div>
          </div>
          <p className="mt-4 text-sm text-gray-700 dark:text-gray-200">{selected.explanation}</p>
          <dl className="mt-3 space-y-1 text-sm text-gray-600 dark:text-gray-300">
            <div><dt className="inline font-medium">How it's calculated: </dt><dd className="inline">{data.howCalculated}</dd></div>
            {selected.period.partial && <div>Started {formatIst(selected.period.effectiveStart, { year: true })}, partway through this period.</div>}
            {definition.pointInTime && sourceRecords && sourceRecords.asOf && <div>This is a snapshot as of {formatIst(sourceRecords.asOf, { time: true, year: true })} (IST).</div>}
          </dl>
          <RetrospectiveBox key={selected.id} result={selected} onSaved={reload} />

          {isManager && assignment.isActive && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 dark:border-gray-700">
              {targetDraft === null ? (
                <button type="button" className="text-sm text-primary-700 hover:underline dark:text-primary-300" onClick={() => setTargetDraft(assignment.target === null ? '' : String(assignment.target))}>Edit target</button>
              ) : (
                <>
                  <label htmlFor="kd-edit-target" className="text-sm text-gray-600 dark:text-gray-300">Target</label>
                  <div className="relative w-32">
                    {adorn && <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-500">{adorn}</span>}
                    <input id="kd-edit-target" type="number" step="any" className={`input !py-1.5 text-sm ${adorn ? 'pl-6' : ''}`} value={targetDraft} onChange={(e) => setTargetDraft(e.target.value)} autoFocus
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveTarget(); } if (e.key === 'Escape') setTargetDraft(null); }} />
                  </div>
                  <button type="button" className="btn btn-primary !py-1.5 text-sm" onClick={saveTarget}>Save</button>
                  <button type="button" className="btn btn-secondary !py-1.5 text-sm" onClick={() => setTargetDraft(null)}>Cancel</button>
                  <span className="text-xs text-gray-500">Applies to the current period and later ones.</span>
                </>
              )}
            </div>
          )}
        </Panel>
      ) : (
        <Panel><p className="py-4 text-center text-sm text-gray-500">No results recorded for this KPI yet.</p></Panel>
      )}

      {history.length > 0 && (
        <Panel title={`History (last ${history.length} ${history.length === 1 ? 'period' : 'periods'})`}>
          <div className="mb-4 h-56" aria-label="Actual against target by period"><Chart type="bar" data={chart.data} options={chart.options} plugins={[eventMarkersPlugin]} /></div>
          <KpiEvents events={data.events || []} definitionId={definition._id} canManage={isManager} onChanged={reload} />
          <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs uppercase tracking-wider text-gray-500 dark:bg-gray-700/50 dark:text-gray-400">
                <tr><th className="px-3 py-2">Period</th><th className="px-3 py-2">Target</th><th className="px-3 py-2">Actual</th><th className="px-3 py-2">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {history.map((h) => (
                  <tr key={h.id} className={selected && h.id === selected.id ? 'bg-primary-50 dark:bg-primary-900/20' : ''}>
                    <td className="px-3 py-2">
                      <button type="button" onClick={() => setPeriod(h.period.key)} aria-current={selected && h.id === selected.id ? 'true' : undefined} className="text-left font-medium text-gray-900 hover:underline dark:text-white">
                        {h.period.label}{h.state === 'open' ? ' · open' : ''}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-gray-600 dark:text-gray-300"><KpiValue value={h.target} unit={definition.unit} /></td>
                    <td className="px-3 py-2 text-gray-600 dark:text-gray-300"><KpiValue value={h.actual} unit={definition.unit} /></td>
                    <td className="px-3 py-2"><KpiStatusPill status={h.status} />{h.retrospective && <span title={h.retrospective.text} className="ml-2 text-xs text-amber-700 dark:text-amber-300">· note</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {definition.source === 'auto' && sourceRecords && selected && (
        <Panel title={`Source records · ${selected.period.label}`}>
          <SourceRecords records={sourceRecords} />
          {sourceRecords.rows.length >= 200 && <p className="mt-2 text-xs text-gray-500">Showing the first 200 rows.</p>}
        </Panel>
      )}

      {definition.source === 'manual' && selected && (
        <Panel title={`Updates · ${selected.period.label}`}>
          {entries.length === 0 ? <p className="py-4 text-center text-sm text-gray-500">No values have been entered for this period.</p> : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {entries.map((e, i) => (
                <li key={i} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
                  <span className="w-36 flex-shrink-0 text-xs text-gray-500 dark:text-gray-400">{formatIst(e.enteredAt, { time: true })} IST</span>
                  <span className="w-28 flex-shrink-0 text-sm text-gray-700 dark:text-gray-200">{e.enteredBy}</span>
                  <span className="w-24 flex-shrink-0 text-sm font-semibold text-gray-900 dark:text-white"><KpiValue value={e.value} unit={definition.unit} /></span>
                  <span className="min-w-0 flex-1 text-sm text-gray-600 dark:text-gray-300">{e.note}{e.late && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Late</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {updating && selected && <KpiUpdateModal isOpen row={selected} periods={history} onClose={() => setUpdating(false)} onSaved={reload} />}
    </div>
  );
};

export default KpiDetail;

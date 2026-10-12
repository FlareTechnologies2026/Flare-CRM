import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronRightIcon, ExclamationTriangleIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { teamAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useJobRoles } from '../context/JobRolesContext';
import KpiStatusPill from '../components/kpis/KpiStatusPill';
import BucketCounts from '../components/analytics/BucketCounts';
import DataState from '../components/analytics/DataState';
import PeriodModeControl from '../components/analytics/PeriodModeControl';
import useUrlState from '../components/analytics/useUrlState';
import DirectoryTab from '../components/team/DirectoryTab';
import { formatIst } from '../components/kpis/kpiStatus';

const DEFAULTS = { tab: 'performance', scope: '', jobRole: '', status: 'all', q: '', mode: 'now', frequency: '', date: '' };
const STATUS_OPTIONS = [['all', 'All'], ['attention', 'Needs attention'], ['awaiting', 'Awaiting update']];
const clock = (iso) => formatIst(iso, { time: true }).split(', ').pop();

// Team › Performance: who needs attention now, and why. Every KPI number comes from the same server read path as the
// KPI pages; "work now" is context (cards, projects), not a score. People are sorted by what needs attention, never ranked.
const Performance = ({ state, setState, can }) => {
  const { jobRoles: JOB_ROLES, jobRoleLabel } = useJobRoles();
  const navigate = useNavigate();
  const location = useLocation();
  const back = `/team${location.search}`; // lets the person page return to exactly this filtered view
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [qInput, setQInput] = useState(state.q);

  useEffect(() => { const t = setTimeout(() => setState({ q: qInput }), 300); return () => clearTimeout(t); }, [qInput]); // eslint-disable-line react-hooks/exhaustive-deps

  const params = useMemo(() => ({
    mode: state.mode,
    ...(state.mode === 'period' ? { frequency: state.frequency } : {}),
    ...(state.date ? { date: state.date } : {}),
    ...(state.scope ? { scope: state.scope } : {}),
    ...(state.jobRole ? { jobRole: state.jobRole } : {}),
    ...(state.status !== 'all' ? { status: state.status } : {}),
    ...(state.q ? { q: state.q } : {}),
  }), [state.mode, state.frequency, state.date, state.scope, state.jobRole, state.status, state.q]);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    teamAPI.getOverview(params)
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Could not load the team.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [params]);
  useEffect(() => load(), [load]);

  const period = data && state.mode === 'period' ? data.periods[state.frequency] : null;
  const personQuery = (() => {
    const p = new URLSearchParams();
    if (state.mode === 'period') { p.set('mode', 'period'); p.set('frequency', state.frequency); if (state.date) p.set('date', state.date); }
    const s = p.toString();
    return s ? `?${s}` : '';
  })();

  const summary = data && data.summary;
  const reviewLink = state.mode === 'period' ? `/reports?report=review&frequency=${state.frequency}${state.date ? `&date=${encodeURIComponent(state.date)}` : ''}` : null;
  const kpiAccess = data ? data.kpiAccess : true;
  const people = data ? data.people : [];

  const freshness = !data ? null : state.mode === 'now'
    ? `Live · as of ${clock(data.generatedAt)} IST · KPIs in their current periods`
    : `${period ? period.label : ''} · ${period && period.live ? `Live · as of ${clock(data.generatedAt)} IST` : 'Final'}`;

  const empty = data && people.length === 0;
  const emptyMessage = data && data.scope.applied === 'my_projects'
    ? 'No one is on your active projects.'
    : state.status !== 'all' ? 'No one matches this filter.' : 'No team members found.';

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
        {data && data.scope.available && (
          <select value={data.scope.applied} onChange={(e) => setState({ scope: e.target.value })} aria-label="Who to show" className="input w-auto">
            <option value="my_projects">People on my projects</option>
            <option value="all">Everyone</option>
          </select>
        )}
        <select value={state.jobRole} onChange={(e) => setState({ jobRole: e.target.value })} aria-label="Filter by job role" className="input w-auto">
          <option value="">All job roles</option>
          {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        {kpiAccess && (
          <div role="group" aria-label="Status filter" className="inline-flex rounded-xl bg-gray-100 p-0.5 dark:bg-gray-700">
            {STATUS_OPTIONS.map(([key, text]) => (
              <button key={key} type="button" aria-pressed={state.status === key} onClick={() => setState({ status: key })}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${state.status === key ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-800 dark:text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'}`}>{text}</button>
            ))}
          </div>
        )}
        <div className="relative min-w-[12rem] flex-1 lg:max-w-xs">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search by name…" aria-label="Search people" className="input pl-10" />
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <PeriodModeControl value={state} period={period} onChange={(patch) => setState(patch)} />
        {freshness && <p className="text-sm text-gray-500 dark:text-gray-400">{freshness}</p>}
      </div>

      {summary && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-700 dark:text-gray-200" aria-label="Summary">
          <span><strong>{summary.people}</strong> {summary.people === 1 ? 'person' : 'people'}</span>
          {summary.kpis && (
            <>
              <span>
                KPIs on target{' '}
                {reviewLink ? <Link to={reviewLink} className="font-semibold underline">{summary.kpis.onTarget.n} of {summary.kpis.onTarget.of}</Link> : <strong>{summary.kpis.onTarget.n} of {summary.kpis.onTarget.of}</strong>}
              </span>
              <button type="button" onClick={() => setState({ status: 'attention' })} className="underline-offset-2 hover:underline">
                Needs attention <strong>{summary.kpis.below} KPI{summary.kpis.below === 1 ? '' : 's'}</strong> · {summary.attentionPeople} {summary.attentionPeople === 1 ? 'person' : 'people'}
              </button>
              <button type="button" onClick={() => setState({ status: 'awaiting' })} className="underline-offset-2 hover:underline">
                Awaiting update <strong>{summary.kpis.awaiting} KPI{summary.kpis.awaiting === 1 ? '' : 's'}</strong> · {summary.awaitingPeople} {summary.awaitingPeople === 1 ? 'person' : 'people'}
              </button>
            </>
          )}
        </p>
      )}

      {data && !kpiAccess && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
          KPI results need the “View all KPIs” permission (ask an admin). Work on hand is shown below.
        </div>
      )}

      <DataState loading={loading && !data} error={error} onRetry={load} empty={empty}
        emptyMessage={emptyMessage}
        emptyAction={data && data.scope.applied === 'my_projects' ? <button type="button" onClick={() => setState({ scope: 'all' })} className="btn btn-secondary text-sm">Show everyone</button>
          : kpiAccess && can('kpis.manage') && state.status === 'all' ? <Link to="/kpis?tab=library" className="btn btn-secondary text-sm">Open the KPI library</Link> : null}>
        {data && (
          <div className={loading ? 'opacity-60 transition-opacity' : ''}>
            {/* Wide screens: a table */}
            <div className="hidden overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700 md:block">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-700/50">
                  <tr>
                    {['Person', ...(kpiAccess ? ['KPI status', 'Needs attention'] : []), 'Work now', ...(kpiAccess ? ['Last update'] : []), ''].map((h, i) => (
                      <th key={i} scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">{h || <span className="sr-only">Open</span>}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-700 dark:bg-gray-800">
                  {people.map((p) => (
                    <tr key={p.user._id} onClick={() => navigate(`/team/${p.user._id}${personQuery}`, { state: { back } })} className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/40">
                      <th scope="row" className="px-3 py-3 text-left">
                        <Link to={`/team/${p.user._id}${personQuery}`} state={{ back }} onClick={(e) => e.stopPropagation()} className="font-medium text-gray-900 hover:underline dark:text-white">{p.user.firstName} {p.user.lastName}</Link>
                        <div className="text-xs font-normal text-gray-500 dark:text-gray-400">{jobRoleLabel(p.user.jobRole) || 'No job role'}</div>
                      </th>
                      {kpiAccess && <td className="px-3 py-3"><BucketCounts counts={p.kpi && p.kpi.counts} /></td>}
                      {kpiAccess && <td className="px-3 py-3"><Attention kpi={p.kpi} /></td>}
                      <td className="px-3 py-3"><WorkNow work={p.work} /></td>
                      {kpiAccess && <td className="px-3 py-3 text-gray-600 dark:text-gray-300">{p.kpi && p.kpi.lastUpdateAt ? formatIst(p.kpi.lastUpdateAt) : '—'}</td>}
                      <td className="px-3 py-3 text-right"><ChevronRightIcon className="inline h-5 w-5 text-gray-400" aria-hidden="true" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phones: stacked cards */}
            <ul className="space-y-3 md:hidden">
              {people.map((p) => (
                <li key={p.user._id}>
                  <Link to={`/team/${p.user._id}${personQuery}`} state={{ back }} className="block rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium text-gray-900 dark:text-white">{p.user.firstName} {p.user.lastName}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{jobRoleLabel(p.user.jobRole) || 'No job role'}</p>
                      </div>
                      <ChevronRightIcon className="h-5 w-5 flex-shrink-0 text-gray-400" aria-hidden="true" />
                    </div>
                    {kpiAccess && <div className="mt-2"><BucketCounts counts={p.kpi && p.kpi.counts} /></div>}
                    {kpiAccess && <div className="mt-2"><Attention kpi={p.kpi} /></div>}
                    <div className="mt-2"><WorkNow work={p.work} /></div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DataState>
    </div>
  );
};

// up to two KPIs that need a look, with their status; the rest are summarised
const Attention = ({ kpi }) => {
  if (!kpi || !kpi.attention.length) return <span className="text-sm text-gray-400">—</span>;
  return (
    <div className="space-y-1">
      {kpi.attention.map((a) => (
        <div key={a.assignmentId} className="flex flex-wrap items-center gap-2">
          <KpiStatusPill status={a.status} />
          <span className="text-sm text-gray-700 dark:text-gray-200">{a.name}</span>
          {a.stale && <span className="text-xs text-gray-500">not updated lately</span>}
        </div>
      ))}
      {kpi.attentionTotal > kpi.attention.length && <span className="text-xs text-gray-500 dark:text-gray-400">+{kpi.attentionTotal - kpi.attention.length} more</span>}
    </div>
  );
};

// "9 open · 3 overdue · 2 projects" — overdue is words plus an icon, not colour alone
const WorkNow = ({ work }) => (
  <p className="text-sm text-gray-700 dark:text-gray-200">
    {work.openCards} open
    <span className="text-gray-400"> · </span>
    <span className={work.overdueCards > 0 ? 'inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400' : ''}>
      {work.overdueCards > 0 && <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />}
      {work.overdueCards} overdue
    </span>
    <span className="text-gray-400"> · </span>
    {work.activeProjects} {work.activeProjects === 1 ? 'project' : 'projects'}
  </p>
);

const Team = () => {
  const { user } = useAuth();
  const can = (p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);
  const [state, setState] = useUrlState(DEFAULTS);
  const tab = state.tab === 'directory' ? 'directory' : 'performance';

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Team</h1>
        <p className="text-gray-500 dark:text-gray-400">Who needs attention now, and the people behind the numbers</p>
      </div>

      <div role="tablist" aria-label="Team views" className="flex gap-1 border-b border-gray-200 dark:border-gray-700">
        {[['performance', 'Performance'], ['directory', 'Directory']].map(([key, text]) => (
          <button key={key} role="tab" type="button" aria-selected={tab === key} onClick={() => setState({ tab: key })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${tab === key ? 'border-primary-500 text-primary-700 dark:text-primary-300' : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'}`}>{text}</button>
        ))}
      </div>

      {tab === 'performance' ? <Performance state={state} setState={setState} can={can} /> : <DirectoryTab can={can} />}
    </div>
  );
};

export default Team;

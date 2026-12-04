import React, { useEffect, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, TrophyIcon } from '@heroicons/react/24/outline';
import { kpiAPI } from '../../services/api';
import useKpiMeta from './useKpiMeta';
import KpiStatusPill from './KpiStatusPill';
import { formatKpiValue } from './KpiValue';
import { FREQUENCY_LABEL, formatIst } from './kpiStatus';
import ReviewFlagsPanel from './ReviewFlagsPanel';
import RingGauge from '../ui/RingGauge';
import AvatarStack from '../ui/AvatarStack';
import MyReportsPanel from './MyReportsPanel';

// The monthly leaderboard. Everything shown (points, scores, ranks, who is visible) comes from the server
// (backend/services/kpi/points.js and leaderboard.js); this component only renders it.
const fullName = (p) => `${p.firstName || ''} ${p.lastName || ''}`.trim() || 'Unknown';
const score = (s) => (s === null || s === undefined ? '—' : Number(s).toLocaleString('en-IN', { maximumFractionDigits: 1 }));

const StateBadge = ({ data }) => {
  if (data.state === 'final') {
    return <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-200">Final · frozen {formatIst(data.frozenAt, { year: true })}</span>;
  }
  if (data.state === 'provisional') {
    const due = new Date(data.finalFrom) > new Date(data.computedAt);
    return <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Provisional · {due ? `final from ${formatIst(data.finalFrom, { year: true })}` : 'becomes final when the monthly run completes'}</span>;
  }
  return <span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-800 dark:bg-green-900/40 dark:text-green-200">Live · as of {formatIst(data.computedAt, { time: true })}</span>;
};

const KpiBreakdown = ({ kpis }) => (
  <table className="w-full text-sm">
    <thead>
      <tr className="text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
        <th className="py-1.5 pr-3 font-medium">KPI</th>
        <th className="py-1.5 pr-3 font-medium">Value / target</th>
        <th className="py-1.5 pr-3 font-medium">Status</th>
        <th className="py-1.5 text-right font-medium">Points</th>
      </tr>
    </thead>
    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
      {kpis.map((k) => (
        <tr key={k.assignment}>
          <td className="py-2 pr-3 text-gray-900 dark:text-white">
            {k.name}
            <span className="ml-1.5 text-xs text-gray-400">{FREQUENCY_LABEL[k.frequency] || ''}{k.periods > 1 ? ` · ${k.periodsScored} of ${k.periods} scored` : ''}</span>
          </td>
          <td className="py-2 pr-3 text-gray-600 dark:text-gray-300">
            {formatKpiValue(k.actual, k.unit)} / {k.target === null ? 'No target' : `${k.direction === 'lower_is_better' ? '≤ ' : ''}${formatKpiValue(k.target, k.unit)}`}
          </td>
          <td className="py-2 pr-3">{k.status ? <KpiStatusPill status={k.status} /> : '—'}</td>
          <td className="py-2 text-right font-semibold text-gray-900 dark:text-white">{k.points === null ? <span className="font-normal text-gray-400">not scored</span> : k.points}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

const LeaderboardTab = ({ user, can, children }) => {
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null); // expanded row (managers)
  const { meta } = useKpiMeta();
  const jobRoleLabel = (k) => (k && meta ? (meta.jobRoles.find((r) => r.key === k) || {}).label || '' : '');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    kpiAPI.getLeaderboard(month ? { month } : undefined)
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Could not load the leaderboard.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [month]);

  const me = data?.me;
  const myId = String(user?._id || user?.id || '');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="lb-month" className="sr-only">Month</label>
          <select id="lb-month" className="input !w-auto" value={month || data?.month?.key || ''} onChange={(e) => setMonth(e.target.value)} disabled={!data}>
            {(data?.months || []).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
          {data && <StateBadge data={data} />}
        </div>
        <details className="text-sm text-gray-600 dark:text-gray-300">
          <summary className="cursor-pointer select-none text-primary-700 dark:text-primary-300">How points work</summary>
          <div className="glass mt-2 max-w-xl space-y-1 rounded-3xl p-3 text-xs leading-relaxed">
            <p>Each KPI earns its achievement against target: 80% of target = 80 points, up to {data?.rules.pointsCap ?? 120}. For “lower is better” KPIs it is inverted.</p>
            <p>While a period is running, a KPI that builds up is judged against where it should be by today, like its status.</p>
            <p>Updating a value replaces it, so updating more often earns nothing extra. A manual KPI that is never reported scores 0 once its period ends.</p>
            <p>Your monthly score is the average of your KPI points. You need at least {data?.rules.minScoredKpis ?? 2} scored KPIs to be ranked. Ties share a rank.</p>
          </div>
        </details>
      </div>

      {loading && !data && <div className="h-40 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" aria-hidden="true" />}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">{error}</p>}

      {data && (
        <>
          {/* My standing */}
          <section aria-labelledby="lb-me" className="glass rounded-3xl p-5">
            <h2 id="lb-me" className="text-sm font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">My standing · {data.month.label}</h2>
            {me ? (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
                  <RingGauge pct={me.score == null ? 0 : Math.min(100, (me.score / (data.rules.pointsCap || 120)) * 100)} value={score(me.score)} label="score" size={96}
                    tone={me.score == null ? 'accent' : me.score >= 100 ? 'good' : me.score >= 80 ? 'accent' : 'warn'} />
                  <div>
                    <p className="text-3xl font-semibold tracking-tight text-ink dark:text-white">{me.rank ? `#${me.rank}` : 'Not ranked'}<span className="ml-2 text-base font-normal text-slate-500">{me.rank ? `of ${data.totalRanked}` : ''}</span></p>
                    <p className="text-sm text-slate-500 dark:text-slate-400">{me.kpisScored} of {me.kpisTotal} KPIs scored</p>
                  </div>
                </div>
                {me.reason && <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{me.reason}</p>}
                {me.kpis?.length > 0 && <div className="mt-4"><KpiBreakdown kpis={me.kpis} /></div>}
              </>
            ) : (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">You have no KPI results in {data.month.label}, so you are not on this leaderboard.</p>
            )}
          </section>

          {/* Ranking */}
          <section aria-labelledby="lb-rank">
            <h2 id="lb-rank" className="mb-2 flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
              <TrophyIcon className="h-5 w-5 text-amber-500" aria-hidden="true" />
              {data.canViewAll ? 'Everyone' : `Top ${data.rules.topN}`}
              <span className="text-sm font-normal text-gray-500">· {data.totalRanked} ranked</span>
            </h2>
            {data.rows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">Nobody is ranked for {data.month.label} yet.</p>
            ) : (
              <>
              <ol className="stagger-children space-y-2 md:hidden">
                {data.rows.map((p) => (
                  <li key={p.user} className={`glass flex items-center gap-3 rounded-3xl p-3 ${p.user === myId ? 'ring-2 ring-ink/20 dark:ring-white/30' : ''}`}>
                    <span className="w-8 text-center text-lg font-semibold text-ink dark:text-white">{p.rank <= 3 ? ['🥇', '🥈', '🥉'][p.rank - 1] : `#${p.rank}`}</span>
                    <AvatarStack people={[{ _id: p.user, firstName: p.firstName, lastName: p.lastName }]} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink dark:text-white">{fullName(p)}{p.user === myId ? ' (you)' : ''}</span>
                      <span className="block truncate text-xs text-slate-500">{jobRoleLabel(p.jobRole) || '—'} · {p.kpisScored} of {p.kpisTotal} KPIs</span>
                    </span>
                    <span className="text-lg font-semibold text-ink dark:text-white">{score(p.score)}</span>
                  </li>
                ))}
              </ol>
              <div className="glass hidden overflow-x-auto rounded-3xl md:block">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-900/40">
                    <tr className="text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      <th scope="col" className="w-16 px-4 py-2 font-medium">Rank</th>
                      <th scope="col" className="px-4 py-2 font-medium">Name</th>
                      <th scope="col" className="px-4 py-2 font-medium">Job role</th>
                      <th scope="col" className="px-4 py-2 font-medium">KPIs scored</th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {data.rows.map((p) => {
                      const mine = p.user === myId;
                      const expandable = Boolean(p.kpis);
                      const isOpen = open === p.user;
                      return (
                        <React.Fragment key={p.user}>
                          <tr className={mine ? 'bg-primary-50/60 dark:bg-primary-900/20' : ''}>
                            <td className="px-4 py-2.5 font-semibold text-gray-900 dark:text-white">{p.rank <= 3 ? ['🥇', '🥈', '🥉'][p.rank - 1] : `#${p.rank}`}</td>
                            <td className="px-4 py-2.5 text-gray-900 dark:text-white">
                              {expandable ? (
                                <button type="button" onClick={() => setOpen(isOpen ? null : p.user)} aria-expanded={isOpen} className="inline-flex items-center gap-1 hover:underline">
                                  {isOpen ? <ChevronDownIcon className="h-4 w-4" /> : <ChevronRightIcon className="h-4 w-4" />}
                                  {fullName(p)}
                                </button>
                              ) : fullName(p)}
                              {mine && <span className="ml-2 text-xs text-primary-700 dark:text-primary-300">(you)</span>}
                            </td>
                            <td className="px-4 py-2.5 text-gray-600 dark:text-gray-300">{jobRoleLabel(p.jobRole) || '—'}</td>
                            <td className="px-4 py-2.5 text-gray-600 dark:text-gray-300">{p.kpisScored} of {p.kpisTotal}</td>
                            <td className="px-4 py-2.5 text-right text-base font-semibold text-gray-900 dark:text-white">{score(p.score)}</td>
                          </tr>
                          {expandable && isOpen && (
                            <tr><td colSpan={5} className="bg-gray-50 px-6 py-3 dark:bg-gray-900/30"><KpiBreakdown kpis={p.kpis} /></td></tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
            {!data.canViewAll && me && me.rank && me.rank > data.rules.topN && (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">You are #{me.rank} of {data.totalRanked}.</p>
            )}
          </section>

          {data.canViewAll && data.unranked.length > 0 && (
            <section aria-labelledby="lb-unranked">
              <h2 id="lb-unranked" className="mb-2 text-sm font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Not ranked ({data.unranked.length})</h2>
              <ul className="glass divide-y divide-gray-100 rounded-3xl text-sm dark:divide-gray-700">
                {data.unranked.map((p) => (
                  <li key={p.user} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                    <span className="text-gray-900 dark:text-white">{fullName(p)} <span className="text-gray-400">· {jobRoleLabel(p.jobRole) || 'No job role'}</span></span>
                    <span className="text-gray-500 dark:text-gray-400">{p.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <MyReportsPanel />
          {can && can('kpis.review') && <ReviewFlagsPanel user={user} />}
          {children}
        </>
      )}
    </div>
  );
};

export default LeaderboardTab;

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip, Legend } from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { reportAPI, userAPI } from '../../services/api';
import { useTheme } from '../../context/ThemeContext';
import DataState from '../analytics/DataState';
import FreshnessNote from '../analytics/FreshnessNote';
import useReport from '../analytics/useReport';
import { chartColors } from './reportUtils';
import { LEAD_CATEGORIES } from '../../utils/leadCategories';
import { LEAD_STAGES, OPEN_STAGES, stageLabel } from '../../utils/leadStages';
import { formatMoney, personName, shortDate } from '../../utils/leadFormat';
import { StageBadge } from '../leads/LeadUi';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-gray-300';
const td = 'px-3 py-2 text-gray-800 dark:text-gray-100';
const STAGE_COLORS = { new: '#3b82f6', contacted: '#0d9488', discovery_call: '#9333ea', proposal_sent: '#d97706', negotiation: '#ea580c', won: '#16a34a', lost: '#dc2626' };

const Kpi = ({ label, value, note }) => (
  <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
    <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{label}</p>
    <p className="mt-1 text-xl font-bold text-gray-900 dark:text-white break-words sm:text-2xl">{value}</p>
    {note && <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{note}</p>}
  </div>
);

// The lead pipeline: what is open, what is promised, what is late, and how deals are closing.
const LeadPipelineReport = ({ state, setState }) => {
  const { isDarkMode } = useTheme();
  const colors = chartColors(isDarkMode);
  const [team, setTeam] = useState([]);
  useEffect(() => { userAPI.getAssignable().then((r) => setTeam(r.data.data || [])).catch(() => {}); }, []);

  const params = useMemo(() => ({
    ...(state.from ? { from: state.from } : {}),
    ...(state.to ? { to: state.to } : {}),
    ...(state.leadOwner ? { owner: state.leadOwner } : {}),
    ...(state.leadCategory ? { category: state.leadCategory } : {}),
  }), [state.from, state.to, state.leadOwner, state.leadCategory]);
  const { data, loading, error, reload } = useReport(reportAPI.getLeadMetrics, params);

  const dateError = state.from && state.to && state.from > state.to ? 'The start date must be on or before the end date.' : '';

  const stageChart = data && {
    labels: data.stages.map((s) => s.label),
    datasets: [{ label: 'Leads', data: data.stages.map((s) => s.count), backgroundColor: data.stages.map((s) => STAGE_COLORS[s.stage]), borderRadius: 4 }],
  };
  const ownerChart = data && {
    labels: data.owners.map((o) => (o.owner ? o.owner.name : 'Unassigned')),
    datasets: OPEN_STAGES.map((stage) => ({ label: stageLabel(stage), data: data.owners.map((o) => o.byStage[stage] || 0), backgroundColor: STAGE_COLORS[stage] })),
  };
  const link = (extra) => `/leads?${new URLSearchParams(extra).toString()}`;
  const pv = data && data.pipelineValue;

  return (
    <div className="space-y-5">
      <form className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(e) => e.preventDefault()} aria-label="Lead pipeline filters">
        <label className="text-sm font-medium text-gray-800 dark:text-gray-200">Closed from
          <input type="date" value={state.from} max={state.to || undefined} onChange={(e) => setState({ from: e.target.value })} className="input mt-1" />
        </label>
        <label className="text-sm font-medium text-gray-800 dark:text-gray-200">Closed to
          <input type="date" value={state.to} min={state.from || undefined} onChange={(e) => setState({ to: e.target.value })} className="input mt-1" />
        </label>
        <label className="text-sm font-medium text-gray-800 dark:text-gray-200">Owner
          <select value={state.leadOwner} onChange={(e) => setState({ leadOwner: e.target.value })} className="input mt-1">
            <option value="">Everyone</option>
            <option value="unassigned">Unassigned</option>
            {team.map((m) => <option key={m._id} value={m._id}>{personName(m)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-gray-800 dark:text-gray-200">Category
          <select value={state.leadCategory} onChange={(e) => setState({ leadCategory: e.target.value })} className="input mt-1">
            <option value="">All categories</option>
            {LEAD_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            <option value="uncategorised">Uncategorised</option>
          </select>
        </label>
        <p className="text-xs text-gray-600 dark:text-gray-400 sm:col-span-2 xl:col-span-4">
          The dates only apply to deals that closed in that period (conversion rate and average days to close). Stages, owners, proposals and overdue follow-ups are always as of now.
          {dateError && <span role="alert" className="ml-1 font-medium text-red-700 dark:text-red-400">{dateError}</span>}
        </p>
      </form>

      <DataState loading={loading && !data} error={error} onRetry={reload} rows={3}>
        {data && (
          <div className={`space-y-5 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
            <FreshnessNote live generatedAt={data.generatedAt} />

            <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
              <Kpi label="Pipeline value" value={formatMoney(pv.totalInr, 'INR')} note={`${pv.count} proposal${pv.count === 1 ? '' : 's'}${pv.byCurrency.USD ? `, includes ${formatMoney(pv.byCurrency.USD, 'USD')} at ₹${pv.rate}` : ''}${pv.missingAmount ? `; ${pv.missingAmount} without an amount` : ''}`} />
              <Kpi label="Proposals pending" value={data.proposalsPending.count} note="Proposal Sent and Negotiation" />
              <Kpi label="Overdue follow-ups" value={data.overdueFollowUps.count} />
              <Kpi label="Conversion rate" value={data.conversion.rate === null ? '—' : `${data.conversion.rate}%`} note={`${data.conversion.won} won, ${data.conversion.lost} lost`} />
              <Kpi label="Average days to close" value={data.avgDaysToClose.days === null ? '—' : data.avgDaysToClose.days} note={`based on ${data.avgDaysToClose.n} deal${data.avgDaysToClose.n === 1 ? '' : 's'}`} />
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <figure className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
                <figcaption className="text-sm font-semibold text-gray-900 dark:text-white">Leads by stage (now)</figcaption>
                <div className="h-64" role="img" aria-label={`Bar chart of leads by stage: ${data.stages.map((s) => `${s.label} ${s.count}`).join(', ')}`}>
                  <Bar data={stageChart} options={{
                    indexAxis: 'y', responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.parsed.x} leads` } } },
                    scales: { x: { beginAtZero: true, ticks: { color: colors.tick, precision: 0 }, grid: { color: colors.grid } }, y: { ticks: { color: colors.tick }, grid: { display: false } } },
                  }} />
                </div>
                <table className="w-full text-sm">
                  <caption className="sr-only">Leads by stage</caption>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {data.stages.map((s) => <tr key={s.stage}><th scope="row" className="py-1 text-left font-normal"><StageBadge stage={s.stage} /></th><td className="py-1 text-right font-semibold text-gray-900 dark:text-white">{s.count}</td></tr>)}
                  </tbody>
                </table>
              </figure>

              <figure className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
                <figcaption className="text-sm font-semibold text-gray-900 dark:text-white">Open leads by owner</figcaption>
                {data.owners.length === 0 ? <p className="text-sm text-gray-600 dark:text-gray-400">No open leads for these filters.</p> : (
                  <>
                    <div className="h-64" role="img" aria-label={`Stacked bar chart of open leads by owner: ${data.owners.map((o) => `${o.owner ? o.owner.name : 'Unassigned'} ${o.total}`).join(', ')}`}>
                      <Bar data={ownerChart} options={{
                        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
                        plugins: { legend: { position: 'bottom', labels: { color: colors.tick, boxWidth: 12 } } },
                        scales: { x: { stacked: true, beginAtZero: true, ticks: { color: colors.tick, precision: 0 }, grid: { color: colors.grid } }, y: { stacked: true, ticks: { color: colors.tick }, grid: { display: false } } },
                      }} />
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <caption className="sr-only">Open leads by owner and stage</caption>
                        <thead><tr><th scope="col" className={th}>Owner</th>{OPEN_STAGES.map((s) => <th key={s} scope="col" className={th}>{stageLabel(s)}</th>)}<th scope="col" className={th}>Total</th></tr></thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                          {data.owners.map((o) => (
                            <tr key={o.owner ? o.owner.id : 'unassigned'}>
                              <th scope="row" className="px-3 py-2 text-left font-normal text-gray-900 dark:text-white">{o.owner ? <Link className="underline" to={link({ assignedTo: o.owner.id })}>{o.owner.name}</Link> : <Link className="underline" to={link({ assignedTo: 'unassigned' })}>Unassigned</Link>}</th>
                              {OPEN_STAGES.map((s) => <td key={s} className={td}>{o.byStage[s] || 0}</td>)}
                              <td className={`${td} font-semibold`}>{o.total}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </figure>
            </div>

            <section aria-labelledby="overdue-h" className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
              <h3 id="overdue-h" className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white"><ExclamationTriangleIcon className="h-4 w-4 text-red-600" aria-hidden="true" />Overdue follow-ups ({data.overdueFollowUps.count})</h3>
              {data.overdueFollowUps.count === 0 ? <p className="text-sm text-gray-600 dark:text-gray-400">Nothing is overdue.</p> : (
                <div className="space-y-4">
                  {data.overdueFollowUps.byOwner.map((g) => (
                    <div key={g.owner ? g.owner.id : 'unassigned'}>
                      <p className="text-sm font-semibold text-gray-900 dark:text-white">
                        {g.owner ? g.owner.name : 'Unassigned'} <span className="font-normal text-gray-600 dark:text-gray-400">({g.count})</span>{' '}
                        <Link className="text-xs font-normal underline" to={link({ assignedTo: g.owner ? g.owner.id : 'unassigned', followUp: 'overdue' })}>Open in leads</Link>
                      </p>
                      <ul className="mt-1 divide-y divide-gray-100 dark:divide-gray-700">
                        {g.leads.map((l) => (
                          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                            <Link to={`/leads/${l.id}`} className="font-medium text-gray-900 underline dark:text-white">{l.name}</Link>
                            <span className="flex items-center gap-2 text-gray-700 dark:text-gray-300"><StageBadge stage={l.stage} size="sm" /> <ExclamationTriangleIcon className="h-4 w-4 text-red-600" aria-hidden="true" /> {l.daysOverdue} day{l.daysOverdue === 1 ? '' : 's'} overdue ({shortDate(l.nextFollowUpDate)})</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section aria-labelledby="pending-h" className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
              <h3 id="pending-h" className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">Proposals pending ({data.proposalsPending.count})</h3>
              {data.proposalsPending.count === 0 ? <p className="text-sm text-gray-600 dark:text-gray-400">No proposals are waiting for an answer.</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Leads in Proposal Sent and Negotiation</caption>
                    <thead><tr>{['Lead', 'Stage', 'Owner', 'Proposal'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                      {data.proposalsPending.leads.map((l) => (
                        <tr key={l.id}>
                          <td className={td}><Link to={`/leads/${l.id}`} className="font-medium underline">{l.name}</Link></td>
                          <td className={td}><StageBadge stage={l.stage} size="sm" /></td>
                          <td className={td}>{l.owner ? l.owner.name : 'Unassigned'}</td>
                          <td className={td}>{l.proposal ? formatMoney(l.proposal.amount, l.proposal.currency) : 'No amount yet'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <p className="text-xs text-gray-600 dark:text-gray-400">Stages in order: {LEAD_STAGES.map((s) => s.label).join(', ')}. Pipeline value is the sum of proposal amounts, unweighted, with dollar proposals converted at the current exchange rate.</p>
          </div>
        )}
      </DataState>
    </div>
  );
};

export default LeadPipelineReport;

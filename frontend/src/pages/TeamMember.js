import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeftIcon, CalendarDaysIcon } from '@heroicons/react/24/outline';
import { teamAPI } from '../services/api';
import { useJobRoles } from '../context/JobRolesContext';
import { isSafeRelativePath } from '../utils/backLink';
import KpiRow from '../components/kpis/KpiRow';
import { HealthCell } from '../components/common/HealthIndicator';
import ComparisonLine from '../components/analytics/ComparisonLine';
import DataState from '../components/analytics/DataState';
import PeriodModeControl from '../components/analytics/PeriodModeControl';
import StatusStrip from '../components/analytics/StatusStrip';
import useUrlState from '../components/analytics/useUrlState';
import { formatIst } from '../components/kpis/kpiStatus';

const ACCESS_LABEL = { superadmin: 'Super Admin', admin: 'Admin', fte: 'Full Time (FTE)', intern: 'Intern' };
const DEFAULTS = { mode: 'now', frequency: '', date: '' };

const Section = ({ title, subtitle, children }) => (
  <section className="space-y-3">
    <div>
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
      {subtitle && <p className="text-sm text-gray-500 dark:text-gray-400">{subtitle}</p>}
    </div>
    {children}
  </section>
);

const InlineError = ({ message }) => (
  <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">{message}</div>
);

// One person: their KPIs (with the previous period and a recent-status strip) and the work context around them.
// The work context is context for a conversation; it doesn't explain the results by itself.
const TeamMember = () => {
  const { jobRoleLabel } = useJobRoles();
  const { userId } = useParams();
  const location = useLocation();
  const [state, setState] = useUrlState(DEFAULTS);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const params = useMemo(() => ({
    mode: state.mode,
    ...(state.mode === 'period' ? { frequency: state.frequency } : {}),
    ...(state.date ? { date: state.date } : {}),
  }), [state.mode, state.frequency, state.date]);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    teamAPI.getMember(userId, params)
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.status === 404 ? "This person isn't in the active team." : err.response?.data?.message || 'Could not load this person.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [userId, params]);
  useEffect(() => load(), [load]);

  // back goes to the exact Team view the user came from (filters included), else plain /team
  const stateBack = location.state && location.state.back;
  const backTo = isSafeRelativePath(stateBack) && stateBack.startsWith('/team') ? stateBack : '/team';
  const here = `${location.pathname}${location.search}`;
  const detailQuery = `?from=${encodeURIComponent(here)}`;

  const user = data && data.user;
  const kpi = data && data.kpi;
  const work = data && data.work;
  const period = data && state.mode === 'period' ? data.workPeriod : null;
  const trendFrequency = state.mode === 'period' ? state.frequency : 'monthly';
  const leaveDays = work ? work.leave.reduce((s, l) => s + l.days, 0) : 0;

  return (
    <div className="space-y-6 pb-8">
      <Link to={backTo} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:underline dark:text-gray-400"><ArrowLeftIcon className="h-4 w-4" /> Back to Team</Link>

      <DataState loading={loading && !data} error={error} onRetry={load} rows={3}>
        {user && (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{user.firstName} {user.lastName}</h1>
                <p className="text-gray-500 dark:text-gray-400">{[jobRoleLabel(user.jobRole) || 'No job role', ACCESS_LABEL[user.role] || user.role].join(' · ')}</p>
              </div>
              {data.kpiAccess && <Link to={`/reports?report=trends&owner=${user._id}&frequency=${trendFrequency}`} className="btn btn-secondary text-sm">View trends in Reports</Link>}
            </div>

            {work && work.leave.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-900/20 dark:text-blue-200">
                <CalendarDaysIcon className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden="true" />
                <span>On approved leave {leaveDays} {leaveDays === 1 ? 'day' : 'days'} in this period ({work.leave.map((l) => `${formatIst(l.startDate)}–${formatIst(l.endDate)}`).join(', ')})</span>
              </div>
            )}

            <PeriodModeControl value={state} period={period} onChange={(patch) => setState(patch)} />

            <Section title="KPIs">
              {!data.kpiAccess ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
                  KPI results need the “View all KPIs” permission (ask an admin).
                </div>
              ) : data.errors && data.errors.kpi ? <InlineError message={data.errors.kpi} />
                : kpi && kpi.rows.length === 0 ? <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-600">No KPIs are assigned to this person{state.mode === 'period' ? ' for this period' : ''}.</p>
                  : kpi && (
                    <div className="space-y-4">
                      {kpi.rows.map((row) => {
                        const strip = kpi.strips[row.assignmentId];
                        const prevPeriod = strip && strip.periods.length > 1 ? strip.periods[strip.periods.length - 2] : null;
                        return (
                          <div key={row.id} className="space-y-2">
                            <KpiRow row={row} detailQuery={detailQuery} />
                            <div className="space-y-2 px-1">
                              <ComparisonLine comparison={kpi.comparisons[row.assignmentId]} unit={row.definition.unit} target={row.target} prevLabel={prevPeriod ? prevPeriod.label : 'previous period'} />
                              {strip && <StatusStrip periods={strip.periods} cells={strip.cells} unit={row.definition.unit}
                                hrefFor={(cell) => `/kpis/${row.assignmentId}?period=${encodeURIComponent(cell.periodKey)}&from=${encodeURIComponent(here)}`} />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
            </Section>

            <Section title="Work context" subtitle="Context to help a conversation. It doesn't explain the results on its own.">
              {data.errors && data.errors.work ? <InlineError message={data.errors.work} /> : work && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
                    <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">Overdue open cards ({work.overdueCards.length})</h3>
                    {work.overdueCards.length === 0 ? <p className="text-sm text-gray-500">Nothing overdue.</p> : (
                      <ul className="space-y-2">
                        {work.overdueCards.slice(0, 10).map((c) => (
                          <li key={c.cardId} className="text-sm">
                            <Link to={`/projects/${c.projectId}`} className="font-medium text-gray-900 hover:underline dark:text-white">{c.title}</Link>
                            <p className="text-xs text-gray-500 dark:text-gray-400">{c.projectName} · {c.daysOverdue} {c.daysOverdue === 1 ? 'day' : 'days'} overdue</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
                    <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">Completed this period ({work.completed.count})</h3>
                    {work.completed.count === 0 ? <p className="text-sm text-gray-500">No cards completed in this period.</p> : (
                      <ul className="space-y-2">
                        {work.completed.rows.slice(0, 10).map((c, i) => (
                          <li key={i} className="text-sm">
                            <p className="font-medium text-gray-900 dark:text-white">{c.title}</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">{c.project || '—'} · {formatIst(c.doneAt)}{c.onTime === false ? ' · late' : ''}</p>
                          </li>
                        ))}
                        {work.completed.count > 10 && <li className="text-xs text-gray-500">+{work.completed.count - 10} more</li>}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
                    <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">Active projects ({work.activeProjects.length})</h3>
                    {work.activeProjects.length === 0 ? <p className="text-sm text-gray-500">Not on any active project.</p> : (
                      <ul className="space-y-2">
                        {work.activeProjects.map((p) => (
                          <li key={p._id} className="flex items-center justify-between gap-2 text-sm">
                            <div className="min-w-0">
                              <Link to={`/projects/${p._id}`} className="block truncate font-medium text-gray-900 hover:underline dark:text-white">{p.name}</Link>
                              <span className="text-xs text-gray-500 dark:text-gray-400">{p.role === 'manager' ? 'Project manager' : 'Team member'}</span>
                            </div>
                            <HealthCell percentage={p.deadlineHealth} status={p.healthStatus} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </Section>
          </>
        )}
      </DataState>
    </div>
  );
};

export default TeamMember;

import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { reportAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';
import DataState from '../analytics/DataState';
import FreshnessNote from '../analytics/FreshnessNote';
import PeriodModeControl from '../analytics/PeriodModeControl';
import useReport from '../analytics/useReport';
import { monthYear } from './reportUtils';

// "3 on time · 1 late · 1 pending": zero parts are left out; a period with nothing due says so
function cellText(c) {
  const parts = [];
  if (c.onTime) parts.push(`${c.onTime} on time`);
  if (c.late) parts.push(`${c.late} late`);
  if (c.notReported) parts.push(`${c.notReported} not reported`);
  if (c.pending) parts.push(`${c.pending} pending`);
  return parts.length ? parts.join(' · ') : 'Nothing due';
}

// Update completeness (manual KPIs only): are people reporting, and on time? "On time" means the first value arrived
// before the period ended; "late" afterwards; "not reported" is a finished period with nothing entered; "pending" is
// a period still open with nothing entered yet.
const CompletenessReport = ({ state, setState }) => {
  const { jobRoles: JOB_ROLES, jobRoleLabel } = useJobRoles();
  const params = useMemo(() => ({
    frequency: state.frequency,
    periods: state.periods || 3,
    ...(state.date ? { date: state.date } : {}),
    ...(state.jobRole ? { jobRole: state.jobRole } : {}),
  }), [state.frequency, state.periods, state.date, state.jobRole]);
  const { data, loading, error, reload } = useReport(reportAPI.getKpiCompleteness, params);

  const last = data && data.periods.length ? data.periods[data.periods.length - 1] : null;
  const s = data && data.summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PeriodModeControl allowNow={false} value={{ mode: 'period', frequency: state.frequency }} period={last} onChange={(p) => setState({ frequency: p.frequency, date: p.date })} />
        <select value={state.periods || '3'} onChange={(e) => setState({ periods: e.target.value })} aria-label="Number of periods" className="input w-auto">
          {[['3', 'Last 3 periods'], ['6', 'Last 6 periods'], ['12', 'Last 12 periods']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        <select value={state.jobRole} onChange={(e) => setState({ jobRole: e.target.value })} aria-label="Job role" className="input w-auto">
          <option value="">All job roles</option>
          {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
      </div>

      <DataState loading={loading && !data} error={error} onRetry={reload} rows={3} empty={data && data.rows.length === 0}
        emptyMessage="No manually reported KPIs in these periods.">
        {data && (
          <div className={`space-y-4 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
            <div>
              <p className="text-base text-gray-900 dark:text-white">
                Reported on time <strong>{s.onTime} of {s.of}</strong>{s.pct != null && ` (${s.pct}%)`}
                <span className="text-sm text-gray-500 dark:text-gray-400"> · {s.pending} still pending</span>
              </p>
              <FreshnessNote live={Boolean(last && last.live)} generatedAt={data.generatedAt} historyStartLabel={data.historyStart && data.periods.length && new Date(data.periods[0].start) < new Date(data.historyStart) ? monthYear(data.historyStart) : ''} />
            </div>
            <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="bg-gray-50 dark:bg-gray-700/50">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Person</th>
                    {data.periods.map((p) => <th key={p.key} scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">{p.label}</th>)}
                    <th scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Not updated lately</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-700 dark:bg-gray-800">
                  {data.rows.map((r) => (
                    <tr key={r.owner._id}>
                      <th scope="row" className="px-3 py-2 text-left">
                        <Link to={`/team/${r.owner._id}`} className="font-medium text-gray-900 hover:underline dark:text-white">{r.owner.firstName} {r.owner.lastName}</Link>
                        <div className="text-xs font-normal text-gray-500">{jobRoleLabel(r.owner.jobRole) || ''}</div>
                      </th>
                      {r.cells.map((c) => <td key={c.periodKey} className="px-3 py-2 text-gray-700 dark:text-gray-200">{cellText(c)}</td>)}
                      <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{r.cells[r.cells.length - 1].stale || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </DataState>
    </div>
  );
};

export default CompletenessReport;

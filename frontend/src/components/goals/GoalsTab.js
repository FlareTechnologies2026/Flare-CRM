import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { goalAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';
import { formatIst } from '../kpis/kpiStatus';
import GoalFormModal from './GoalFormModal';
import { goalState, Pill, personName } from './goalMeta';
import GoalMap from './GoalMap';
import PillTabs from '../ui/PillTabs';

// KPIs -> Goals: company goals with the team goals under them. Progress rolls up from the linked KPIs' current results.
const Progress = ({ rollup }) => (
  <div className="w-full sm:w-56">
    <div className="mb-1 flex justify-between text-xs text-gray-500 dark:text-gray-400">
      <span>{rollup.progressPct === null ? 'No KPI results to judge yet' : `${rollup.good} of ${rollup.good + rollup.below} KPI results on target`}</span>
      {rollup.progressPct !== null && <span>{rollup.progressPct}%</span>}
    </div>
    <div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" aria-hidden="true">
      <div className="h-full rounded-full bg-primary-500" style={{ width: `${rollup.progressPct || 0}%` }} />
    </div>
  </div>
);

const GoalCard = ({ g, jobRoleLabel, depth = 0 }) => (
  <li style={{ marginLeft: `${Math.min(depth, 4) * 1.5}rem` }} className={`rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 ${depth ? 'border-l-4 border-l-primary-200 dark:border-l-primary-900' : ''}`}>
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <Link to={`/kpis/goals/${g.id}`} className="font-medium text-gray-900 hover:underline dark:text-white">{g.title}</Link>
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">{g.level === 'company' ? 'Company' : `Team${g.jobRole ? ` · ${jobRoleLabel(g.jobRole)}` : ''}`}</span>
          <Pill meta={goalState(g)} />
          {g.checkInDue && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Check-in due</span>}
        </p>
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{personName(g.owner)} · {formatIst(g.startDate, { year: true })} – {formatIst(g.endDate, { year: true })} · {g.kpis.length} KPI{g.kpis.length === 1 ? '' : 's'}</p>
      </div>
      <Progress rollup={g.rollup} />
    </div>
  </li>
);

const GoalsTab = ({ can }) => {
  const [status, setStatus] = useState('active');
  const [goals, setGoals] = useState(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState('map'); // 'map' | 'list'
  const { jobRoleLabel } = useJobRoles() || { jobRoleLabel: (k) => k };

  const load = () => {
    setError('');
    goalAPI.list({ status }).then((res) => setGoals(res.data.data)).catch((err) => setError(err.response?.data?.message || 'Could not load goals.'));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [status]);

  const ids = new Set((goals || []).map((g) => g.id));
  const roots = (goals || []).filter((g) => !g.parent || !ids.has(g.parent));
  const childrenOf = (id) => (goals || []).filter((g) => g.parent === id);
  const renderTree = (g, depth) => (
    <React.Fragment key={g.id}>
      <GoalCard g={g} jobRoleLabel={jobRoleLabel} depth={depth} />
      {depth < 20 && childrenOf(g.id).map((c) => renderTree(c, depth + 1))}
    </React.Fragment>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-gray-500 dark:text-gray-400">Company and team goals. Link KPIs to a goal to see how it is going; owners post a check-in at least monthly.</p>
        <div className="flex flex-wrap items-center gap-2">
          <PillTabs size="sm" label="Goals view" options={[{ key: 'map', label: 'Map' }, { key: 'list', label: 'List' }]} value={view} onChange={setView} />
          <select aria-label="Show" className="input !w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option><option value="closed">Closed</option><option value="all">All</option>
          </select>
          {can('kpis.manage') && <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>New goal</button>}
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">{error}</p>}
      {!goals && !error && <div className="h-32 animate-pulse rounded-3xl bg-white/60 dark:bg-white/[0.05]" aria-hidden="true" />}
      {goals && goals.length === 0 && <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">No {status === 'all' ? '' : status} goals yet.</p>}
      {goals && goals.length > 0 && view === 'map' && <GoalMap goals={goals} jobRoleLabel={jobRoleLabel} />}
      {goals && goals.length > 0 && view === 'list' && (
        <ul className="space-y-2">
          {roots.map((g) => renderTree(g, 0))}
        </ul>
      )}
      <GoalFormModal isOpen={creating} goal={null} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />
    </div>
  );
};

export default GoalsTab;

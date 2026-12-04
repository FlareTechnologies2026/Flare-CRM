import React from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import MyKpisTab from '../components/kpis/MyKpisTab';
import LibraryTab from '../components/kpis/LibraryTab';
import LeaderboardTab from '../components/kpis/LeaderboardTab';
import GoalsTab from '../components/goals/GoalsTab';
import PillTabs from '../components/ui/PillTabs';

// KPIs: what am I expected to achieve, how am I performing, what needs my attention.
// Tabs live in ?tab= so a link can be shared. The Library only appears for people who manage KPIs. The old Team tab
// now lives at /team (Performance). The Leaderboard is for everyone; what each person sees is decided by the server.
const Kpis = () => {
  const { user } = useAuth();
  const can = (p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);
  const [params, setParams] = useSearchParams();
  if (params.get('tab') === 'team') return <Navigate to="/team" replace />;

  const tabs = [
    { key: 'my', label: 'My KPIs', show: true },
    { key: 'leaderboard', label: 'Leaderboard', show: true },
    { key: 'goals', label: 'Goals', show: true },
    { key: 'library', label: 'Library', show: can('kpis.manage') },
  ].filter((t) => t.show);
  const tab = tabs.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'my';

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink dark:text-white">KPIs</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">What is expected, how it is going, and what needs attention</p>
      </div>

      {tabs.length > 1 && (
        <PillTabs label="KPI views" options={tabs} value={tab} onChange={(key) => setParams(key === 'my' ? {} : { tab: key })} />
      )}

      {tab === 'my' && <MyKpisTab user={user} />}
      {tab === 'leaderboard' && <LeaderboardTab user={user} can={can} />}
      {tab === 'goals' && <GoalsTab can={can} />}
      {tab === 'library' && <LibraryTab />}
    </div>
  );
};

export default Kpis;

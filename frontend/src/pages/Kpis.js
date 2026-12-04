import React from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import MyKpisTab from '../components/kpis/MyKpisTab';
import LibraryTab from '../components/kpis/LibraryTab';
import LeaderboardTab from '../components/kpis/LeaderboardTab';
import GoalsTab from '../components/goals/GoalsTab';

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
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">KPIs</h1>
        <p className="text-gray-500 dark:text-gray-400">What is expected, how it is going, and what needs attention</p>
      </div>

      {tabs.length > 1 && (
        <div role="tablist" aria-label="KPI views" className="flex gap-1 border-b border-gray-200 dark:border-gray-700">
          {tabs.map((t) => (
            <button key={t.key} role="tab" type="button" aria-selected={tab === t.key} onClick={() => setParams(t.key === 'my' ? {} : { tab: t.key })}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${tab === t.key ? 'border-primary-500 text-primary-700 dark:text-primary-300' : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'}`}>
              {t.label}
            </button>
          ))}
        </div>
      )}

      {tab === 'my' && <MyKpisTab user={user} />}
      {tab === 'leaderboard' && <LeaderboardTab user={user} can={can} />}
      {tab === 'goals' && <GoalsTab can={can} />}
      {tab === 'library' && <LibraryTab />}
    </div>
  );
};

export default Kpis;

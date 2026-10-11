import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import MyKpisTab from '../components/kpis/MyKpisTab';
import TeamTab from '../components/kpis/TeamTab';
import LibraryTab from '../components/kpis/LibraryTab';

// KPIs: what am I expected to achieve, how am I performing, what needs my attention.
// Tabs live in ?tab= so a link can be shared. Team and Library only appear for people who may use them.
const Kpis = () => {
  const { user } = useAuth();
  const can = (p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);
  const [params, setParams] = useSearchParams();

  const tabs = [
    { key: 'my', label: 'My KPIs', show: true },
    { key: 'team', label: 'Team', show: can('kpis.view_all') || can('kpis.manage') },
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
      {tab === 'team' && <TeamTab />}
      {tab === 'library' && <LibraryTab />}
    </div>
  );
};

export default Kpis;

import React, { useState } from 'react';
import { Card } from '../common/Card';
import { Avatar } from '../leads/LeadUi';
import StatusPicker from './StatusPicker';
import useLiveStatus from './useLiveStatus';
import { useJobRoles } from '../../context/JobRolesContext';
import { personName } from '../leaves/leaveUtils';
import { LIVE_STATUS } from './attendanceUtils';

// Who is available right now. The server sends only the status: no times, places or meeting names.
const TeamStatus = ({ canMark }) => {
  const { jobRoleLabel } = useJobRoles();
  const { data, loading, error, saving, reload, setStatus } = useLiveStatus();
  const [filter, setFilter] = useState('all');
  const people = data?.people || [];
  const filters = [['all', 'Everyone'], ...Object.entries(LIVE_STATUS).map(([key, s]) => [key, s.label])]
    .map(([key, label]) => ({ key, label, count: key === 'all' ? people.length : people.filter((p) => p.status === key).length }));
  const rows = filter === 'all' ? people : people.filter((p) => p.status === filter);

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error} <button type="button" className="underline" onClick={reload}>Retry</button></p>}
      {loading && !data && <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading the team…</p>}
      {data && (
        <>
          {canMark && (data.me.canSet
            ? <StatusPicker me={data.me} saving={saving} onPick={setStatus} />
            : <p className="text-sm text-gray-600 dark:text-gray-400">You can set your status while you are checked in.</p>)}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
            {filters.map((f) => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${filter === f.key ? 'border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink' : 'border-gray-200 text-gray-700 hover:border-gray-400 dark:border-white/10 dark:text-gray-300 dark:hover:border-white/30'}`}>
                {LIVE_STATUS[f.key] && <span aria-hidden="true" className={`h-2 w-2 flex-shrink-0 rounded-full ${LIVE_STATUS[f.key].dot}`} />}
                {f.label} <span className="tabular-nums">{f.count}</span>
              </button>
            ))}
          </div>
          <Card className="!rounded-md">
            {rows.length === 0 ? (
              <p className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">{people.length ? 'Nobody has this status right now.' : 'Nobody can check in yet.'}</p>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-white/10">
                {rows.map((p) => {
                  const s = LIVE_STATUS[p.status] || { label: p.status, dot: 'bg-gray-400' };
                  return (
                    <li key={p.user._id} className="flex items-center gap-3 p-4">
                      <Avatar user={p.user} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{personName(p.user)}</p>
                        <p className="truncate text-xs text-gray-500 dark:text-gray-400">{jobRoleLabel(p.user.jobRole)}</p>
                      </div>
                      <p className="flex flex-shrink-0 items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                        <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${s.dot}`} />
                        {s.label}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
};

export default TeamStatus;

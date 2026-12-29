import React, { useEffect, useState } from 'react';
import { Card } from '../common/Card';
import { Avatar } from '../leads/LeadUi';
import StatusPicker from './StatusPicker';
import useLiveStatus from './useLiveStatus';
import { useJobRoles } from '../../context/JobRolesContext';
import { personName } from '../leaves/leaveUtils';
import { LIVE_STATUS, TAG, formatDistance, formatTime } from './attendanceUtils';

// Who is available right now. Check-in times, tags and distances are sent to managers only; meeting names to nobody.
const TeamStatus = ({ canMark }) => {
  const { jobRoleLabel } = useJobRoles();
  const { data, loading, error, saving, reload, setStatus, clearStatus, updatedAt } = useLiveStatus();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 10000);
    return () => clearInterval(id);
  }, []);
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
            ? <StatusPicker me={data.me} saving={saving} onPick={setStatus} onClear={clearStatus} />
            : <p className="text-sm text-gray-600 dark:text-gray-400">You can set your status while you are checked in.</p>)}
          {updatedAt && <p className="text-xs text-gray-500 dark:text-gray-400">Updated {Math.max(0, Math.round((Date.now() - updatedAt) / 1000))} s ago</p>}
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
                        {(p.note || p.until) && <p className="break-words text-xs text-gray-500 dark:text-gray-400">{[p.note, p.until && `until ${formatTime(p.until)}`].filter(Boolean).join(' · ')}</p>}
                        {p.checkInAt && <p className="text-xs text-gray-500 dark:text-gray-400">{[`In ${formatTime(p.checkInAt)}`, ...p.tags.map((t) => TAG[t]?.label || t), p.distanceMeters !== undefined && formatDistance(p.distanceMeters)].filter(Boolean).join(' · ')}</p>}
                      </div>
                      <p className="flex flex-shrink-0 items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                        {p.wfh && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-200">WFH</span>}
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

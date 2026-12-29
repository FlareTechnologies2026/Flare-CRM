import React, { useEffect, useState } from 'react';
import RequestList from './RequestList';
import { attendanceAPI } from '../../services/api';
import { formatKey } from '../leaves/leaveUtils';

// The Requests tab: ask for WFH or a correction, the WFH days already set for you, and your own requests.
const MyRequests = ({ canMark, remote, refreshKey, onAsk, onChanged }) => {
  const [days, setDays] = useState([]);
  useEffect(() => {
    let current = true;
    attendanceAPI.getWfhDays().then((res) => { if (current) setDays(res.data.data); }).catch(() => {}); // extra information only
    return () => { current = false; };
  }, [refreshKey]);
  // The superadmin's list holds everyone's days; the ones for named people are in Settings
  const mine = days.filter((d) => d.scope === 'all' || !d.users);

  return (
    <div className="space-y-4">
      {canMark && (
        <div className="flex flex-wrap gap-3">
          {!remote && <button type="button" className="btn btn-primary" onClick={() => onAsk({ type: 'wfh' })}>Request work from home</button>}
          <button type="button" className="btn btn-secondary" onClick={() => onAsk({ type: 'correction' })}>Request a correction</button>
        </div>
      )}
      {!remote && <p className="text-sm text-gray-600 dark:text-gray-400">Working Saturdays are work from home for everyone, so they need no request.</p>}
      {!remote && mine.length > 0 && (
        <div className="rounded-md border border-gray-200 p-4 text-sm dark:border-white/10">
          <h2 className="font-medium text-gray-900 dark:text-white">Work-from-home days set by the company</h2>
          <ul className="mt-1 space-y-0.5 text-gray-600 dark:text-gray-400">{mine.map((d) => <li key={d._id}>{formatKey(d.date)}: {d.reason}</li>)}</ul>
        </div>
      )}
      <RequestList mine refreshKey={refreshKey} onChanged={onChanged} emptyText="You have not sent any requests." />
    </div>
  );
};

export default MyRequests;

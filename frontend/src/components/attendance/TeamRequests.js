import React, { useState } from 'react';
import RequestList from './RequestList';

const VIEWS = [['Pending', 'Waiting'], ['Approved', 'Approved'], ['Rejected', 'Rejected'], ['Cancelled', 'Cancelled'], ['', 'All']];

// The team's requests, above the team's day. Opens on the ones that are waiting for a decision.
const TeamRequests = ({ refreshKey, onChanged }) => {
  const [status, setStatus] = useState('Pending');
  return (
    <section className="space-y-3" aria-labelledby="team-requests">
      <div className="flex items-center justify-between gap-3">
        <h2 id="team-requests" className="text-sm font-semibold text-gray-900 dark:text-white">Requests</h2>
        <div>
          <label htmlFor="team-requests-status" className="sr-only">Show requests</label>
          <select id="team-requests-status" className="input !w-auto !py-1.5 !text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
            {VIEWS.map(([value, label]) => <option key={label} value={value}>{label}</option>)}
          </select>
        </div>
      </div>
      <RequestList status={status} refreshKey={refreshKey} onChanged={onChanged} emptyText={status === 'Pending' ? 'No requests are waiting for a decision.' : 'No requests to show.'} />
    </section>
  );
};

export default TeamRequests;

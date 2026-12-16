import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '../common/Card';
import { leaveAPI } from '../../services/api';
import { errorMessage, formatWhen } from './leaveUtils';

const EVENT = { submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', admin_cancelled: 'Cancelled by admin', expired: 'Expired' };
const WHO = { applicant: 'the applicant', reviewer: 'a reviewer', ceo: 'the CEO' };

// Leave emails that failed or are still waiting. Hidden when everything has been delivered.
const NotificationProblems = ({ isSuperadmin, refreshKey }) => {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    leaveAPI.getNotificationProblems().then((res) => setRows(res.data.data || [])).catch(() => setRows([]));
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);

  const retry = async () => {
    setBusy(true);
    try {
      const res = await leaveAPI.retryNotifications();
      toast.success(`Emails sent: ${res.data.data.sent}, still failing: ${res.data.data.failed}`);
      load();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not retry the emails'));
    } finally {
      setBusy(false);
    }
  };

  if (rows.length === 0) return null;
  return (
    <Card className="!rounded-md">
      <CardHeader action={isSuperadmin && <button type="button" className="btn btn-secondary !py-1.5 !px-3" onClick={retry} disabled={busy}>{busy ? 'Retrying…' : 'Retry now'}</button>}>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Emails not delivered yet ({rows.length})</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">Decisions are never affected. These are retried automatically every 15 minutes.</p>
      </CardHeader>
      <CardBody className="!p-4">
        <ul className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
          {rows.map((r) => (
            <li key={r._id}>
              {EVENT[r.event] || r.event} email to {WHO[r.audience] || r.audience}: {r.status}{r.attempts ? `, ${r.attempts} ${r.attempts === 1 ? 'attempt' : 'attempts'}` : ''}{r.error ? ` (${r.error})` : ''} · {formatWhen(r.updatedAt)}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
};

export default NotificationProblems;

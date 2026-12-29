import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '../common/Card';
import EmployeePicker from '../common/EmployeePicker';
import ConfirmModal from '../expenses/ConfirmModal';
import { attendanceAPI } from '../../services/api';
import { useAttendance } from '../../context/AttendanceContext';
import { formatKey, personName, todayKey } from '../leaves/leaveUtils';
import { requestError } from './attendanceUtils';

const empty = { date: '', scope: 'all', users: [], reason: '' };

// Settings -> Attendance (superadmin): days that are work from home for everyone or for some people.
const WfhDaysPanel = () => {
  const { enabled } = useAttendance();
  const [days, setDays] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);

  const load = useCallback(() => {
    setLoadError('');
    attendanceAPI.getWfhDays().then((res) => setDays(res.data.data)).catch((e) => setLoadError(requestError(e, 'Could not load the WFH days')));
  }, []);
  useEffect(() => { load(); }, [load]);

  const change = (patch) => { setError(''); setForm((f) => ({ ...f, ...patch })); };
  const ready = form.date && form.reason.trim().length >= 5 && (form.scope === 'all' || form.users.length > 0);

  const add = async (e) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      await attendanceAPI.declareWfh({ date: form.date, scope: form.scope, reason: form.reason.trim(), ...(form.scope === 'users' ? { users: form.users.map((u) => u._id) } : {}) });
      toast.success('WFH day added');
      setForm(empty);
      load();
    } catch (err) {
      setError(requestError(err, 'Could not add the WFH day'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (reason) => {
    setBusy(true);
    try {
      await attendanceAPI.removeWfh(removing._id, { reason });
      toast.success('WFH day removed');
    } catch (err) {
      toast.error(requestError(err, 'Could not remove the WFH day'));
    } finally {
      setBusy(false);
      setRemoving(null);
      load();
    }
  };

  return (
    <Card>
      <CardHeader>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Work-from-home days</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">On these days people still check in, but their location is not checked. The people covered are told by email, also when a day is removed. Working Saturdays are already work from home for everyone.</p>
      </CardHeader>
      <CardBody>
        <div className="max-w-2xl space-y-6">
          {!enabled ? <p className="text-sm text-gray-500 dark:text-gray-400">Available once attendance has a start date.</p> : (
            <form onSubmit={add} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="wfh-date" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Date</label>
                  <input id="wfh-date" type="date" className="input" min={todayKey()} value={form.date} onChange={(e) => change({ date: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="wfh-scope" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">For</label>
                  <select id="wfh-scope" className="input" value={form.scope} onChange={(e) => change({ scope: e.target.value })}>
                    <option value="all">Everyone</option>
                    <option value="users">Some people</option>
                  </select>
                </div>
              </div>
              {form.scope === 'users' && <EmployeePicker label="People" value={form.users} onChange={(users) => change({ users })} />}
              <div>
                <label htmlFor="wfh-reason" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Reason</label>
                <input id="wfh-reason" className="input" maxLength={500} value={form.reason} onChange={(e) => change({ reason: e.target.value })} placeholder="For example: office maintenance" />
              </div>
              {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
              <button type="submit" className="btn btn-primary" disabled={!ready || busy}>{busy && !removing ? 'Adding…' : 'Add WFH day'}</button>
            </form>
          )}
          {loadError && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{loadError} <button type="button" className="underline" onClick={load}>Retry</button></p>}
          {days && days.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">No WFH days are planned.</p>}
          {days && days.length > 0 && (
            <ul className="divide-y divide-gray-200 dark:divide-white/10">
              {days.map((d) => (
                <li key={d._id} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-gray-900 dark:text-white">{formatKey(d.date)} · {d.scope === 'all' ? 'Everyone' : (d.users || []).map(personName).join(', ')}</p>
                    <p className="break-words text-gray-600 dark:text-gray-400">{d.reason}</p>
                  </div>
                  <button type="button" className="btn btn-secondary flex-shrink-0 !px-2.5 !py-1 text-xs" onClick={() => setRemoving(d)} aria-label={`Remove ${formatKey(d.date)}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardBody>
      <ConfirmModal isOpen={!!removing} title="Remove this WFH day?" confirmLabel="Remove" danger busy={busy} reasonLabel="Reason" reasonRequired onConfirm={remove} onClose={() => setRemoving(null)}>
        <p>The people it covers are told by email to work as usual. Anyone who has already checked in today keeps their check-in as WFH.</p>
      </ConfirmModal>
    </Card>
  );
};

export default WfhDaysPanel;

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { attendanceAPI } from '../../services/api';
import { todayKey } from '../leaves/leaveUtils';
import { requestError, shiftDay, weekdayIndex } from './attendanceUtils';

const MIN_REASON = 10;
const label = 'mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300';

// Ask to work from home on a date, or to correct a day's times. `request` is null (closed) or { type, date? }.
// The rules (dates, window, leave) are checked by the server, and its answer is shown here.
const RequestModal = ({ request, windowDays, startDate, onClose, onSent }) => {
  const [form, setForm] = useState({ date: '', checkInAt: '', checkOutAt: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(request); // keeps the wording while the dialog fades out

  useEffect(() => {
    if (!request) return;
    setShown(request);
    setForm({ date: request.date || todayKey(), checkInAt: '', checkOutAt: '', reason: '' });
    setError('');
  }, [request]);

  const correction = shown?.type === 'correction';
  const today = todayKey();
  const later = (a, b) => (a > b ? a : b);
  const set = (key) => (e) => { const { value } = e.target; setError(''); setForm((f) => ({ ...f, [key]: value })); };
  const saturday = !correction && !!form.date && weekdayIndex(form.date) === 5;
  const ready = !saturday && form.date && form.reason.trim().length >= MIN_REASON && (!correction || form.checkInAt || form.checkOutAt);

  const submit = async (e) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      await attendanceAPI.createRequest({
        type: shown.type, date: form.date, reason: form.reason.trim(),
        ...(correction && form.checkInAt ? { checkInAt: form.checkInAt } : {}),
        ...(correction && form.checkOutAt ? { checkOutAt: form.checkOutAt } : {})
      });
      toast.success('Request sent');
      onSent();
    } catch (err) {
      setError(requestError(err, 'Could not send the request. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={!!request} onClose={busy ? () => {} : onClose} title={correction ? 'Request a correction' : 'Request work from home'} size="md">
      <form onSubmit={submit} className="sharp-controls space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {correction ? 'Enter only the times that need to change. They are used once someone who manages attendance approves them.' : 'You still check in and check out on that day. Your location is not checked.'}
        </p>
        <div>
          <label htmlFor="request-date" className={label}>Date</label>
          <input id="request-date" type="date" className="input" required value={form.date} onChange={set('date')}
            min={correction ? later(shiftDay(today, -windowDays), startDate) : later(today, startDate)} max={correction ? today : undefined} />
        </div>
        {saturday && <p className="text-sm text-gray-700 dark:text-gray-300" role="status">No request is needed for a Saturday. A working Saturday is already work from home, and a holiday is a day off.</p>}
        {correction && (
          <div className="grid grid-cols-2 gap-4">
            <div><label htmlFor="request-in" className={label}>Check-in</label><input id="request-in" type="time" className="input" value={form.checkInAt} onChange={set('checkInAt')} /></div>
            <div><label htmlFor="request-out" className={label}>Check-out</label><input id="request-out" type="time" className="input" value={form.checkOutAt} onChange={set('checkOutAt')} /></div>
          </div>
        )}
        <div>
          <label htmlFor="request-reason" className={label}>Reason</label>
          <textarea id="request-reason" rows={3} maxLength={500} className="input" required value={form.reason} onChange={set('reason')} aria-describedby="request-reason-help" />
          <p id="request-reason-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">At least {MIN_REASON} characters.</p>
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300" role="alert">{error}</p>}
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Back</button>
          <button type="submit" className="btn btn-primary" disabled={!ready || busy}>{busy ? 'Sending…' : 'Send request'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default RequestModal;

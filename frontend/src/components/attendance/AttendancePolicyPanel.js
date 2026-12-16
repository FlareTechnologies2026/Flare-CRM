import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { MapPinIcon } from '@heroicons/react/24/outline';
import { Card, CardBody, CardHeader } from '../common/Card';
import ConfirmModal from '../expenses/ConfirmModal';
import { attendanceAPI } from '../../services/api';
import { useAttendance } from '../../context/AttendanceContext';
import { errorMessage, formatKey, formatWhen, todayKey } from '../leaves/leaveUtils';
import { formatDistance, getLocation, punchResult } from './attendanceUtils';

const toForm = (p) => ({
  startDate: p.startDate || '',
  officeName: p.office?.name || '',
  lat: p.office ? String(p.office.lat) : '',
  lng: p.office ? String(p.office.lng) : '',
  radiusMeters: String(p.radiusMeters),
  maxAccuracyMeters: String(p.maxAccuracyMeters),
  workStart: p.workStart,
  workEnd: p.workEnd,
  graceMinutes: String(p.graceMinutes),
  correctionWindowDays: String(p.correctionWindowDays),
  ipCheckEnabled: p.ipCheckEnabled,
  officeIps: p.officeIps.join('\n')
});
const inRange = (v, min, max) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max;
const whole = (v, min, max) => inRange(v, min, max) && Number.isInteger(Number(v));
const listIps = (text) => text.split(/[\s,]+/).filter(Boolean);

// The first thing that stops the form from being saved, in words (the server checks the same rules)
const problemWith = (form) => {
  const hasOffice = form.lat.trim() !== '' || form.lng.trim() !== '';
  if (hasOffice && !(inRange(form.lat, -90, 90) && inRange(form.lng, -180, 180))) return 'Enter both the latitude and the longitude of the office.';
  if (form.startDate && !hasOffice) return 'Set the office location before choosing a start date.';
  if (!whole(form.radiusMeters, 20, 5000)) return 'The allowed distance must be between 20 and 5000 m.';
  if (!whole(form.maxAccuracyMeters, 10, 5000)) return 'The accuracy limit must be between 10 and 5000 m.';
  if (!whole(form.graceMinutes, 0, 240)) return 'Grace must be between 0 and 240 minutes.';
  if (!whole(form.correctionWindowDays, 0, 60)) return 'The time limit for corrections must be between 0 and 60 days.';
  if (!form.workStart || !form.workEnd || form.workEnd <= form.workStart) return 'The end of the working day must be after its start.';
  if (form.ipCheckEnabled && !listIps(form.officeIps).length) return 'Add at least one office IP address, or switch the network check off.';
  return '';
};

const Field = ({ id, label, help, children }) => (
  <div>
    <label htmlFor={id} className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
    {children}
    {help && <p id={`${id}-help`} className="mt-1 text-xs text-gray-500 dark:text-gray-400">{help}</p>}
  </div>
);

// Settings -> Attendance (superadmin). Attendance stays off for everyone until a start date is saved.
const AttendancePolicyPanel = () => {
  const { refresh } = useAttendance();
  const [policy, setPolicy] = useState(null);
  const [form, setForm] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [busy, setBusy] = useState(null); // 'pin' | 'test'
  const [pinNote, setPinNote] = useState('');
  const [test, setTest] = useState(null);

  const apply = useCallback((p) => { setPolicy(p); setForm(toForm(p)); }, []);
  const load = useCallback(() => {
    setLoadError('');
    attendanceAPI.getPolicy().then((res) => apply(res.data.data)).catch((e) => setLoadError(errorMessage(e, 'Could not load the attendance settings')));
  }, [apply]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <p className="text-sm text-red-600 dark:text-red-400" role="alert">{loadError} <button type="button" className="underline" onClick={load}>Retry</button></p>;
  if (!form) return <p className="text-sm text-gray-500 dark:text-gray-400" role="status">Loading…</p>;

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setError('');
    setTest(null);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const saved = toForm(policy);
  const locationChanged = ['lat', 'lng', 'radiusMeters', 'maxAccuracyMeters', 'ipCheckEnabled', 'officeIps'].some((k) => form[k] !== saved[k]);
  const problem = problemWith(form);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await attendanceAPI.updatePolicy({
        startDate: form.startDate || null,
        ...(form.lat.trim() ? { office: { name: form.officeName.trim(), lat: Number(form.lat), lng: Number(form.lng) } } : {}),
        radiusMeters: Number(form.radiusMeters),
        maxAccuracyMeters: Number(form.maxAccuracyMeters),
        workStart: form.workStart,
        workEnd: form.workEnd,
        graceMinutes: Number(form.graceMinutes),
        correctionWindowDays: Number(form.correctionWindowDays),
        ipCheckEnabled: form.ipCheckEnabled,
        officeIps: listIps(form.officeIps)
      });
      apply(res.data.data);
      setPinNote('');
      toast.success('Attendance settings saved');
      refresh(); // the menu item appears or disappears
    } catch (e) {
      setError(e.response?.data?.errors?.[0]?.message || errorMessage(e, 'Could not save the settings'));
    } finally {
      setSaving(false);
      setConfirmOff(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    if (problem || saving) return;
    if (policy.startDate && !form.startDate) setConfirmOff(true); else save();
  };

  const pin = async () => {
    setBusy('pin');
    const { location, problem: why } = await getLocation();
    setBusy(null);
    if (!location) {
      setPinNote(why === 'denied' ? 'This browser is not allowed to share your location. Allow it in the site settings, or type the coordinates.' : 'Could not find your location. Try again near a window, or type the coordinates.');
      return;
    }
    setTest(null);
    setForm((f) => ({ ...f, lat: location.lat.toFixed(5), lng: location.lng.toFixed(5) }));
    setPinNote(`Pinned, accurate to about ${formatDistance(location.accuracy)}.${location.accuracy > 50 ? ' That is not very precise. Try again on a phone with GPS, near a window.' : ''} Save to keep it.`);
  };

  const runTest = async () => {
    setBusy('test');
    setError('');
    const { location } = await getLocation();
    try {
      setTest((await attendanceAPI.testLocation(location || {})).data.data);
    } catch (e) {
      setTest(null);
      setError(errorMessage(e, 'Could not run the test'));
    } finally {
      setBusy(null);
    }
  };

  let state = 'Off. Nobody can check in until you save a start date.';
  if (policy.startDate) state = policy.startDate > todayKey() ? `Starts on ${formatKey(policy.startDate)}.` : `On since ${formatKey(policy.startDate)}.`;

  return (
    <Card>
      <CardHeader>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Attendance</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">{state}{policy.updatedAt && ` Last changed ${formatWhen(policy.updatedAt)}.`}</p>
      </CardHeader>
      <CardBody>
        <form onSubmit={submit} className="max-w-2xl space-y-8">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Office location</legend>
            <Field id="att-name" label="Office name"><input id="att-name" className="input" maxLength={100} value={form.officeName} onChange={set('officeName')} placeholder="Office" /></Field>
            <div className="space-y-2">
              <button type="button" className="btn btn-secondary" onClick={pin} disabled={!!busy}><MapPinIcon className="h-5 w-5" aria-hidden="true" />{busy === 'pin' ? 'Finding your location…' : 'Use my current location'}</button>
              <p className="text-xs text-gray-500 dark:text-gray-400" aria-live="polite">{pinNote || 'Press this while you are standing in the office, ideally on a phone.'}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="att-lat" label="Latitude"><input id="att-lat" className="input" value={form.lat} onChange={set('lat')} placeholder="12.97160" /></Field>
              <Field id="att-lng" label="Longitude"><input id="att-lng" className="input" value={form.lng} onChange={set('lng')} placeholder="77.59460" /></Field>
              <Field id="att-radius" label="Allowed distance (m)" help="A check-in further away than this is flagged, not blocked."><input id="att-radius" type="number" min="20" max="5000" className="input" value={form.radiusMeters} onChange={set('radiusMeters')} aria-describedby="att-radius-help" /></Field>
              <Field id="att-accuracy" label="Least precise location accepted (m)" help="Indoor GPS is often 50 to 100 m out. Anything worse than this is flagged."><input id="att-accuracy" type="number" min="10" max="5000" className="input" value={form.maxAccuracyMeters} onChange={set('maxAccuracyMeters')} aria-describedby="att-accuracy-help" /></Field>
            </div>
            <div className="space-y-2">
              <button type="button" className="btn btn-secondary" onClick={runTest} disabled={!!busy || !policy.office || locationChanged}>{busy === 'test' ? 'Testing…' : 'Test from here'}</button>
              <p className="text-xs text-gray-500 dark:text-gray-400" aria-live="polite">
                {test && <><strong className="text-gray-900 dark:text-white">{punchResult(test)}.</strong> {test.verified ? 'A check-in from here would be verified.' : 'A check-in from here would be flagged.'} Nothing was recorded.</>}
                {!test && (!policy.office || locationChanged
                  ? 'Save the office location first, then test what a check-in from here would say.'
                  : 'Shows what a check-in from here would say. Nothing is recorded, and it works before the start date.')}
              </p>
            </div>
          </fieldset>

          <fieldset className="space-y-4">
            <legend className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Working hours (India time, Monday to Saturday)</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="att-work-start" label="Start"><input id="att-work-start" type="time" className="input" value={form.workStart} onChange={set('workStart')} /></Field>
              <Field id="att-work-end" label="End"><input id="att-work-end" type="time" className="input" value={form.workEnd} onChange={set('workEnd')} /></Field>
              <Field id="att-grace" label="Grace (minutes)"><input id="att-grace" type="number" min="0" max="240" className="input" value={form.graceMinutes} onChange={set('graceMinutes')} /></Field>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">Late and left early are worked out when a day is viewed, so changing these hours also changes how past days are shown.</p>
            <Field id="att-window" label="Corrections allowed for the last (days)" help="How far back someone can ask to correct a missed check-in or check-out. 0 means today only."><input id="att-window" type="number" min="0" max="60" className="input sm:max-w-xs" value={form.correctionWindowDays} onChange={set('correctionWindowDays')} aria-describedby="att-window-help" /></Field>
          </fieldset>

          <fieldset className="space-y-4">
            <legend className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Office network</legend>
            <label className="flex items-start gap-3 text-sm text-gray-700 dark:text-gray-300">
              <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-gray-300" checked={form.ipCheckEnabled} onChange={set('ipCheckEnabled')} />
              <span>Also verify anyone on the office network, even when GPS fails. Switch this on only if the office has a fixed (static) public IP address.</span>
            </label>
            <Field id="att-ips" label="Office IP addresses (one per line)" help={`Your current IP is ${policy.yourIp || 'unknown'}. It is the office address only if you are on the office Wi-Fi now.`}>
              <textarea id="att-ips" rows={3} className="input" value={form.officeIps} onChange={set('officeIps')} aria-describedby="att-ips-help" />
            </Field>
          </fieldset>

          <section className="space-y-1 text-sm">
            <h4 className="font-semibold text-gray-900 dark:text-white">Clearing old locations: {policy.locationCleanup.enabled ? 'on' : 'off'}</h4>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {policy.locationCleanup.enabled
                ? `Exact locations are cleared from check-ins older than ${policy.locationRetentionDays} days. Times and results are kept.`
                : `Exact locations are kept until the clean-up is enabled on the server. It would now clear ${policy.locationCleanup.waiting} ${policy.locationCleanup.waiting === 1 ? 'day' : 'days'} older than ${policy.locationRetentionDays} days.`}
            </p>
          </section>

          <fieldset className="space-y-4">
            <legend className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Switch on</legend>
            <Field id="att-start" label="Start date" help="Leave empty to keep attendance off. Days before this date are never counted. A Monday works best.">
              <input id="att-start" type="date" className="input sm:max-w-xs" min={policy.startDate && policy.startDate < todayKey() ? policy.startDate : todayKey()} value={form.startDate} onChange={set('startDate')} aria-describedby="att-start-help" />
            </Field>
          </fieldset>

          {(error || problem) && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error || problem}</p>}
          <button type="submit" className="btn btn-primary" disabled={!!problem || saving}>{saving ? 'Saving…' : 'Save settings'}</button>
        </form>
      </CardBody>
      <ConfirmModal isOpen={confirmOff} title="Switch attendance off?" confirmLabel="Switch off" danger busy={saving} onConfirm={save} onClose={() => setConfirmOff(false)}>
        <p>The Attendance page disappears and nobody can check in or out, including people who are checked in now. What has been recorded is kept.</p>
      </ConfirmModal>
    </Card>
  );
};

export default AttendancePolicyPanel;

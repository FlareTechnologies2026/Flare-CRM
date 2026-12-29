import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckCircleIcon, ExclamationTriangleIcon, MapPinIcon } from '@heroicons/react/24/outline';
import { Card, CardBody } from '../common/Card';
import Modal from '../common/Modal';
import ConfirmModal from '../expenses/ConfirmModal';
import PrivacyNotice from './PrivacyNotice';
import StatusChips from './StatusChips';
import MyStatus from './MyStatus';
import { attendanceAPI } from '../../services/api';
import { useAttendance } from '../../context/AttendanceContext';
import { errorMessage, formatKey } from '../leaves/leaveUtils';
import { extraText, formatClock, formatMinutes, formatTime, getLocation, istClock, punchResult, sentenceCase } from './attendanceUtils';

// One punch of today: its time and result, and (for a flagged one) a place to explain it, once.
const PunchLine = ({ label, punch, field, mode, canMark, onSaved, plain = false }) => {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!punch) return null;
  const canExplain = !punch.verified && !punch.note && canMark;
  const save = async (e) => {
    e.preventDefault();
    if (!note.trim() || busy) return;
    setBusy(true);
    try {
      onSaved((await attendanceAPI.addNote({ punch: field, note: sentenceCase(note) })).data.data);
      toast.success('Note added');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save the note'));
    } finally {
      setBusy(false);
    }
  };
  const Icon = punch.verified ? CheckCircleIcon : ExclamationTriangleIcon;
  return (
    <div className="space-y-2">
      <p className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
        {!plain && <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 flex-shrink-0 ${punch.verified ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`} />}
        <span><strong className="font-semibold text-gray-900 dark:text-white">{label} {formatTime(punch.at)}</strong> · {punchResult(punch, mode)}{canExplain ? ': add a note' : ''}</span>
      </p>
      {punch.note && <p className={`${plain ? '' : 'ml-6 '}text-sm text-gray-500 dark:text-gray-400`}>“{sentenceCase(punch.note)}”</p>}
      {canExplain && (
        <form onSubmit={save} className={`${plain ? '' : 'ml-6 '}flex max-w-md gap-2`}>
          <label htmlFor={`note-${field}`} className="sr-only">Note about this punch ({label.toLowerCase()})</label>
          <input id={`note-${field}`} className="input !py-1.5 !text-sm" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: at a client meeting" />
          <button type="submit" className="btn btn-secondary !py-1.5" disabled={busy || !note.trim()}>{busy ? 'Saving…' : 'Save'}</button>
        </form>
      )}
    </div>
  );
};

// The check-in card, used on the Attendance page and (compact) on the dashboard.
const TodayCard = ({ canMark, compact = false, onPunched }) => {
  const { today, setToday, refresh, serverNow } = useAttendance();
  const [step, setStep] = useState(null); // null | 'locating' | 'saving'
  const [dialog, setDialog] = useState(null); // null | 'notice' | 'about' | 'early' | 'location'
  const [problem, setProblem] = useState('unavailable');
  // The punch being made, fixed when the button is pressed. A dialog stays clickable while it fades out, and by then the next
  // punch is the check-out, so a double-click must never turn a check-in into a check-out.
  const [out, setOut] = useState(false);
  const busy = useRef(false);
  const [, tick] = useState(0);

  const running = !!today?.checkIn && !today?.checkOut && today?.status !== 'on_leave' && today?.status !== 'day_off';
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => tick((n) => n + 1), 15000);
    return () => clearInterval(id);
  }, [running]);

  if (!today?.enabled) return null;

  const nextIsOut = today.next === 'check_out';
  const verb = out ? 'Check out' : 'Check in';
  const nextVerb = nextIsOut ? 'Check out' : 'Check in';

  // Makes one punch. The direction is passed in, because state set in the same click is not readable yet.
  const punch = async (isOut, { withoutLocation = false } = {}) => {
    if (busy.current) return;
    busy.current = true;
    setDialog(null);
    try {
      let location = null;
      if (!withoutLocation) {
        setStep('locating');
        const found = await getLocation();
        location = found.location;
        // Office staff get a chance to fix it first, because a punch can be made only once. Others are not checked anyway.
        if (!location && today.mode === 'office') { setProblem(found.problem); setDialog('location'); return; }
      }
      setStep('saving');
      const res = await (isOut ? attendanceAPI.checkOut : attendanceAPI.checkIn)(location || {});
      setToday(res.data.data);
      toast.success(isOut ? 'Checked out' : 'Checked in');
      if (onPunched) onPunched();
    } catch (err) {
      toast.error(errorMessage(err, `Could not check ${isOut ? 'out' : 'in'}. Check your connection and try again.`));
      refresh(); // for example, already checked in from another device
    } finally {
      busy.current = false;
      setStep(null);
    }
  };

  const start = () => {
    setOut(nextIsOut);
    if (!nextIsOut && today.firstUse) setDialog('notice');
    else if (nextIsOut && istClock(serverNow()) < today.workEnd) setDialog('early');
    else punch(nextIsOut);
  };

  const workedSoFar = running ? Math.max(0, Math.floor((serverNow() - new Date(today.checkIn.at)) / 60000)) : today.minutes;
  let button = null;
  if (today.next === 'done') {
    button = (
      <span className="inline-flex items-center justify-center gap-2 rounded-full bg-emerald-100 px-6 py-3 text-sm font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
        <CheckCircleIcon className="h-5 w-5" aria-hidden="true" /> Done for today
      </span>
    );
  } else if (today.next && canMark) {
    button = (
      <button type="button" onClick={start} disabled={!!step} className={compact
          ? 'inline-flex items-center gap-2 text-base font-semibold text-ink underline-offset-4 hover:underline disabled:opacity-50 dark:text-white'
          : 'btn btn-primary w-full !rounded-md !px-10 !py-4 !text-base sm:w-auto'}>
        <MapPinIcon className="h-5 w-5" aria-hidden="true" />
        {step === 'locating' ? 'Finding your location…' : step === 'saving' ? 'Saving…' : nextVerb}
      </button>
    );
  }

  const Shell = compact ? 'div' : Card; // on the dashboard it sits flat on the page, not in a card
  return (
    <Shell className={compact ? '' : '!rounded-md'}>
      <CardBody className={compact ? '!p-0' : '!p-4'}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className={`min-w-0 flex-1 ${compact ? 'space-y-3' : 'space-y-2'}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className={`font-semibold text-gray-900 dark:text-white ${compact ? 'text-xl tracking-tight' : 'text-sm'}`}>{compact ? 'Attendance' : `Today, ${formatKey(today.date)}`}</h2>
              {today.started && <StatusChips day={today} plain={compact} />}
            </div>
            {!today.started && <p className="text-sm text-gray-600 dark:text-gray-400">Attendance starts on {formatKey(today.startDate)}. You can check in from that day.</p>}
            {today.checkIn && (
              <p className={`${compact ? 'text-[1.7rem]' : 'text-2xl'} font-semibold tabular-nums tracking-tight text-gray-900 dark:text-white`}>
                {compact ? <><span className="text-base font-normal text-gray-500 dark:text-gray-400">Time spent:</span> {formatMinutes(workedSoFar)}</> : <>{formatMinutes(workedSoFar)} <span className="text-sm font-normal text-gray-500 dark:text-gray-400">{running ? 'so far' : 'worked'}</span></>}
              </p>
            )}
            <PunchLine label="Checked in" field="checkIn" punch={today.checkIn} mode={today.mode} canMark={canMark} onSaved={setToday} plain={compact} />
            <PunchLine label="Checked out" field="checkOut" punch={today.checkOut} mode={today.mode} canMark={canMark} onSaved={setToday} plain={compact} />
            {extraText(today) && <p className="text-sm text-gray-600 dark:text-gray-400">{extraText(today)}.</p>}
            {today.checkOut?.auto && <p className="text-sm text-gray-600 dark:text-gray-400">Checked out at {formatClock(today.workEnd)} (automatic).</p>}
            {today.started && today.dayEnded && !today.checkIn && today.status === 'absent' && <p className="text-sm text-gray-600 dark:text-gray-400">The working day ended at {formatClock(today.workEnd)}.</p>}
            {today.status === 'day_off' && !today.checkIn && <p className="text-sm text-gray-600 dark:text-gray-400">Day off today.</p>}
            {today.status === 'on_leave' && !today.checkIn && (
              <p className="text-sm text-gray-600 dark:text-gray-400">You are on approved leave today.</p>
            )}
            {today.started && today.next === 'check_in' && (
              <p className="text-sm text-gray-600 dark:text-gray-400">Working hours are {formatClock(today.workStart)} to {formatClock(today.workEnd)}, with {today.graceMinutes} minutes of grace.</p>
            )}
          </div>
          <div className="flex flex-shrink-0 flex-col items-stretch gap-2 sm:items-end" aria-live="polite">
            {button}
            {step === 'locating' && <p className="text-xs text-gray-500 dark:text-gray-400">If your browser asks, choose Allow.</p>}
            {!compact && <button type="button" className="text-xs text-gray-500 underline-offset-2 hover:underline dark:text-gray-400" onClick={() => setDialog('about')}>What is recorded?</button>}
          </div>
        </div>
        {running && canMark && <div className="mt-3"><MyStatus /></div>}
      </CardBody>

      <PrivacyNotice isOpen={dialog === 'notice' || dialog === 'about'} today={today} onAccept={dialog === 'notice' ? () => punch(false) : undefined} onClose={() => setDialog(null)} />

      <ConfirmModal isOpen={dialog === 'early'} title="Check out for the day?" confirmLabel="Check out" onConfirm={() => punch(true)} onClose={() => setDialog(null)}>
        <p>The working day ends at {formatClock(today.workEnd)}. You can check out only once a day, so use this when you are leaving, not for a break.</p>
      </ConfirmModal>

      <Modal isOpen={dialog === 'location'} onClose={() => setDialog(null)} title={problem === 'denied' ? 'Location is blocked' : 'Could not find your location'} size="sm">
        <div className="space-y-4 text-sm text-gray-700 dark:text-gray-300">
          {problem === 'denied' ? (
            <>
              <p>This browser is not allowed to share your location with the CRM. To allow it:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li><strong>Computer or Android:</strong> tap the icon to the left of the web address, open the site permissions, and set Location to Allow.</li>
                <li><strong>iPhone:</strong> open Settings, Privacy &amp; Security, Location Services, choose your browser, and select While Using the App.</li>
              </ul>
              <p>Then try again. You may need to reload the page first.</p>
            </>
          ) : <p>Check that location is switched on for this device, move closer to a window, and try again.</p>}
          <p>If you continue without it, your {out ? 'check-out' : 'check-in'} is saved but marked as unverified, and you can add a note.</p>
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button type="button" className="btn btn-secondary" onClick={() => punch(out, { withoutLocation: true })}>{verb} without location</button>
            <button type="button" className="btn btn-primary" onClick={() => punch(out)}>Try again</button>
          </div>
        </div>
      </Modal>
    </Shell>
  );
};

export default TodayCard;

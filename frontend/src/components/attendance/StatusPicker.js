import React, { useId, useState } from 'react';
import { LIVE_STATUS, formatTime } from './attendanceUtils';

const CHOICES = ['available', 'away', 'on_call', 'in_meeting', 'do_not_disturb'];
const MINUTES = [['30', 'For 30 minutes'], ['60', 'For 1 hour'], ['120', 'For 2 hours']];

// One tap to say what I am doing, with an optional note and end time chosen first. `me` is my status from the server.
const StatusPicker = ({ me, saving, onPick, onClear }) => {
  const id = useId();
  const [lasts, setLasts] = useState(''); // '' = until I check out, minutes, or 'meeting'
  const [note, setNote] = useState('');
  const pick = (status) => {
    const until = lasts === 'meeting' ? me.meetingEndsAt : lasts ? new Date(Date.now() + Number(lasts) * 60000).toISOString() : undefined;
    onPick({ status, ...(until ? { until } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
    setNote('');
  };
  return (
    <div className="space-y-2">
      <p id={id} className="text-xs font-medium text-gray-500 dark:text-gray-400">My status</p>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={id}>
        {CHOICES.map((key) => {
          const active = me.status === key;
          return (
            <button key={key} type="button" aria-pressed={active} disabled={!!saving} onClick={() => pick(key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50 ${active ? 'border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink' : 'border-gray-200 text-gray-700 hover:border-gray-400 dark:border-white/10 dark:text-gray-300 dark:hover:border-white/30'}`}>
              <span aria-hidden="true" className={`h-2 w-2 flex-shrink-0 rounded-full ${LIVE_STATUS[key].dot}`} />
              {LIVE_STATUS[key].label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-lasts`} className="sr-only">How long the status lasts</label>
        <select id={`${id}-lasts`} className="input !w-auto !py-1 !text-xs" value={lasts} onChange={(e) => setLasts(e.target.value)}>
          <option value="">Until I check out</option>
          {MINUTES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          {me.meetingEndsAt && <option value="meeting">Until my meeting ends</option>}
        </select>
        <label htmlFor={`${id}-note`} className="sr-only">Note with my status</label>
        <input id={`${id}-note`} className="input !w-56 max-w-full !py-1 !text-xs" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional), then choose a status" />
        {me.source === 'manual' && <button type="button" className="text-xs text-gray-500 underline-offset-2 hover:underline disabled:opacity-50 dark:text-gray-400" disabled={!!saving} onClick={onClear}>Clear status</button>}
      </div>
      {(me.note || me.until) && <p className="text-xs text-gray-500 dark:text-gray-400">{[me.note, me.until && `until ${formatTime(me.until)}`].filter(Boolean).join(' · ')}</p>}
      {me.source === 'calendar' && <p className="text-xs text-gray-500 dark:text-gray-400">Set from your calendar. Choose Available if you are free.</p>}
    </div>
  );
};

export default StatusPicker;

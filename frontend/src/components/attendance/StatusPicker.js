import React, { useId } from 'react';
import { LIVE_STATUS } from './attendanceUtils';

const CHOICES = ['available', 'away', 'on_call', 'in_meeting', 'do_not_disturb'];

// One tap to say what I am doing. `me` is { status, source } from the server.
const StatusPicker = ({ me, saving, onPick }) => {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <p id={id} className="text-xs font-medium text-gray-500 dark:text-gray-400">My status</p>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={id}>
        {CHOICES.map((key) => {
          const active = me.status === key;
          return (
            <button key={key} type="button" aria-pressed={active} disabled={!!saving} onClick={() => onPick(key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50 ${active ? 'border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink' : 'border-gray-200 text-gray-700 hover:border-gray-400 dark:border-white/10 dark:text-gray-300 dark:hover:border-white/30'}`}>
              <span aria-hidden="true" className={`h-2 w-2 flex-shrink-0 rounded-full ${LIVE_STATUS[key].dot}`} />
              {LIVE_STATUS[key].label}
            </button>
          );
        })}
      </div>
      {me.source === 'calendar' && <p className="text-xs text-gray-500 dark:text-gray-400">Set from your calendar. Choose Available if you are free.</p>}
    </div>
  );
};

export default StatusPicker;

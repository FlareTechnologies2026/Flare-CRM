import React, { useState } from 'react';
import {
  addMonths, subMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, format, isSameMonth, isSameDay, startOfDay,
} from 'date-fns';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';

// Month grid. Past days are disabled; `markedDays` are days that already have a broadcast.
const CalendarPicker = ({ value, onChange, markedDays = [] }) => {
  const [month, setMonth] = useState(startOfMonth(value || new Date()));
  const today = startOfDay(new Date());

  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(month)),
    end: endOfWeek(endOfMonth(month)),
  });

  return (
    <div className="select-none">
      <div className="flex items-center justify-between mb-2">
        <button type="button" aria-label="Previous month" onClick={() => setMonth(subMonths(month, 1))}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700">
          <ChevronLeftIcon className="h-4 w-4" />
        </button>
        <span className="text-sm font-semibold text-slate-900 dark:text-white">{format(month, 'MMMM yyyy')}</span>
        <button type="button" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700">
          <ChevronRightIcon className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-slate-500 mb-1">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <div key={i} className="py-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const disabled = day < today;
          const selected = value && isSameDay(day, value);
          const marked = markedDays.some((m) => isSameDay(m, day));
          return (
            <button
              key={day.toISOString()}
              type="button"
              disabled={disabled}
              onClick={() => onChange(day)}
              aria-label={format(day, 'PPPP')}
              aria-pressed={!!selected}
              className={`relative h-9 rounded-lg text-sm transition-colors ${
                selected
                  ? 'bg-blue-600 text-white font-semibold'
                  : disabled
                    ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                    : isSameMonth(day, month)
                      ? 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700'
                      : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'
              } ${isSameDay(day, today) && !selected ? 'ring-1 ring-blue-400' : ''}`}
            >
              {format(day, 'd')}
              {marked && (
                <span className={`absolute bottom-1 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full ${selected ? 'bg-white' : 'bg-amber-500'}`} />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default CalendarPicker;

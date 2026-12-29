import React from 'react';
import Badge from '../common/Badge';
import { STATUS, TAG } from './attendanceUtils';

// A day's status and its tags, always as words
const TEXT = { success: 'text-emerald-600 dark:text-emerald-400', warning: 'text-amber-600 dark:text-amber-400', danger: 'text-red-600 dark:text-red-400', info: 'text-blue-600 dark:text-blue-400', purple: 'text-purple-600 dark:text-purple-400', gray: 'text-gray-500 dark:text-gray-400' };

// plain: words only, no coloured pill, and no "Present" (the dashboard shows just what needs attention)
const StatusChips = ({ day, size = 'sm', plain = false }) => {
  const s = STATUS[day.status] || { label: day.status, variant: 'gray' };
  if (plain) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium">
        {day.status !== 'present' && <span className={TEXT[s.variant] || TEXT.gray}>{day.holiday || s.label}</span>}
        {(day.tags || []).map((t) => <span key={t} className={TEXT[TAG[t]?.variant] || TEXT.gray}>{TAG[t]?.label || t}</span>)}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge variant={s.variant} size={size}>{s.mark && <span aria-hidden="true" className="mr-1">{s.mark}</span>}{day.holiday || s.label}</Badge>
      {(day.tags || []).map((t) => <Badge key={t} variant={TAG[t]?.variant || 'gray'} size={size}>{TAG[t]?.label || t}</Badge>)}
    </span>
  );
};

export default StatusChips;

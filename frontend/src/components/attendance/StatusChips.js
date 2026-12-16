import React from 'react';
import Badge from '../common/Badge';
import { STATUS, TAG } from './attendanceUtils';

// A day's status and its tags, always as words
const StatusChips = ({ day, size = 'sm' }) => {
  const s = STATUS[day.status] || { label: day.status, variant: 'gray' };
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge variant={s.variant} size={size}>{s.mark && <span aria-hidden="true" className="mr-1">{s.mark}</span>}{day.holiday || s.label}</Badge>
      {(day.tags || []).map((t) => <Badge key={t} variant={TAG[t]?.variant || 'gray'} size={size}>{TAG[t]?.label || t}</Badge>)}
    </span>
  );
};

export default StatusChips;

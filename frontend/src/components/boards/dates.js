import { format, isSameYear } from 'date-fns';

// Due-date presentation shared by the card tile, the card modal and filters.
// States follow Trello's badges: complete (green), overdue (red), due soon within 24 hours (amber), later (neutral).
const DAY_MS = 24 * 60 * 60 * 1000;

export function dueState(card, now = new Date()) {
  if (!card.deadline) return null;
  if (card.doneAt) return 'complete';
  const t = new Date(card.deadline).getTime();
  if (t < now.getTime()) return 'overdue';
  if (t - now.getTime() <= DAY_MS) return 'soon';
  return 'later';
}

export const DUE_LABEL = { complete: 'Complete', overdue: 'Overdue', soon: 'Due soon', later: 'Due' };

// "Oct 14" or "Oct 14, 5:30 PM". The default time (23:59 local) is not shown.
export function formatDue(value, now = new Date()) {
  if (!value) return '';
  const d = new Date(value);
  const defaultTime = d.getHours() === 23 && d.getMinutes() === 59;
  const day = isSameYear(d, now) ? format(d, 'MMM d') : format(d, 'MMM d, yyyy');
  return defaultTime ? day : `${day}, ${format(d, 'p')}`;
}

export function formatDateRange(start, due, now = new Date()) {
  if (start && due) return `${formatDue(start, now)} to ${formatDue(due, now)}`;
  if (start) return `Starts ${formatDue(start, now)}`;
  return formatDue(due, now);
}

// <input type="date"> / <input type="time"> values (local time) <-> ISO strings
export const toDateInput = (value) => (value ? format(new Date(value), 'yyyy-MM-dd') : '');
export const toTimeInput = (value) => (value ? format(new Date(value), 'HH:mm') : '');

// Time is optional and defaults to 23:59 local (decision D10)
export function fromInputs(date, time) {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time || '23:59').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
}

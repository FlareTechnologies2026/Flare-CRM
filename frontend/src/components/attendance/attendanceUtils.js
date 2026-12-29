// Shared helpers for the Attendance screens. Statuses, lateness and hours come from the server; nothing here recalculates
// them. Dates are IST calendar dates ('YYYY-MM-DD') and every time is shown in IST, whatever the browser's time zone.

import { errorMessage } from '../leaves/leaveUtils';

// Status -> label, colour of the calendar cell, Badge variant and a text symbol (never colour alone)
export const STATUS = {
  present: { label: 'Present', variant: 'success', mark: '✓', cell: 'bg-emerald-100/80 dark:bg-emerald-900/30' },
  wfh: { label: 'WFH', variant: 'info', mark: '⌂', cell: 'bg-blue-100/80 dark:bg-blue-900/30' },
  day_off: { label: 'Day off', variant: 'gray', mark: '–', cell: 'bg-gray-100/80 dark:bg-white/[0.04]' },
  on_leave: { label: 'On leave', variant: 'purple', mark: '→', cell: 'bg-purple-100/70 dark:bg-purple-900/25' },
  absent: { label: 'Absent', variant: 'danger', mark: '✕', cell: 'bg-red-100/70 dark:bg-red-900/25' },
  not_checked_in_yet: { label: 'Not checked in yet', variant: 'warning', mark: '…', cell: '' },
  not_tracked: { label: 'Not tracked', variant: 'gray', mark: '', cell: '' },
  upcoming: { label: 'Upcoming', variant: 'gray', mark: '', cell: '' }
};

export const TAG = {
  late: { label: 'Late', variant: 'warning' },
  left_early: { label: 'Left early', variant: 'warning' },
  auto_checked_out: { label: 'Auto check-out', variant: 'danger' },
  unverified: { label: 'Unverified', variant: 'warning' },
  wfh_day: { label: 'WFH day', variant: 'info' }
};

// Live status -> label and dot colour (always shown next to the words)
export const LIVE_STATUS = {
  available: { label: 'Available', dot: 'bg-emerald-500' },
  away: { label: 'Away', dot: 'bg-amber-500' },
  on_call: { label: 'On a call', dot: 'bg-blue-500' },
  in_meeting: { label: 'In a meeting', dot: 'bg-purple-500' },
  do_not_disturb: { label: 'Do not disturb', dot: 'bg-red-500' },
  checked_out: { label: 'Checked out', dot: 'bg-gray-400 dark:bg-gray-500' },
  not_checked_in: { label: 'Not checked in', dot: 'bg-gray-300 dark:bg-gray-600' },
  on_leave: { label: 'On leave', dot: 'bg-pink-500' },
  day_off: { label: 'Day off', dot: 'bg-slate-500' }
};

// What the Out time reads on an older day that has no stored check-out
export const AUTO_CHECK_OUT = '12:00 am (automatic)';

export const REQUEST_LABEL = { wfh: 'Work from home', correction: 'Correction' };
// The server's own words, including the first field that did not pass its checks
export const requestError = (err, fallback) => err.response?.data?.errors?.[0]?.message || errorMessage(err, fallback);

const time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
export const formatTime = (value) => (value ? time.format(new Date(value)) : '—');

// '18:30' -> '6:30 pm'
export const formatClock = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

// 'HH:MM' in IST for an instant, comparable with the policy's times
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const istClock = (date) => clock.format(date);

export const formatMinutes = (minutes) => (minutes == null ? '—' : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} m`);
// Time beyond the daily cap. Not part of the hours, and never overtime. '' when there is none.
export const extraText = (day) => (day.extraMinutes > 0 ? `+${formatMinutes(day.extraMinutes)} extra time, not counted` : '');
export const formatDistance = (meters) => (meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`);

// The result of one punch in words. `mode` is the day's mode (office, remote or wfh).
export const punchResult = (punch, mode = 'office') => {
  if (!punch) return '';
  if (punch.corrected) return 'Corrected';
  if (punch.auto) return 'Automatic';
  if (mode === 'remote') return 'Working remotely';
  if (mode === 'wfh') return 'Working from home';
  if (punch.verified) return punch.distanceMeters === undefined ? 'Working from home' : `At office, ${formatDistance(punch.distanceMeters)}`;
  if (punch.flags.includes('NO_LOCATION')) return 'No location was shared';
  if (punch.flags.includes('OUTSIDE_GEOFENCE')) return `Outside office, ${formatDistance(punch.distanceMeters)}`;
  return `Location not precise enough${punch.accuracy === undefined ? '' : ` (within ${formatDistance(punch.accuracy)})`}`;
};

// Reads the position once. Never rejects: resolves { location } or { problem: 'denied' | 'unavailable' }.
// The browser's own timeout does not run while it is asking for permission, so there is an outer limit too.
export const getLocation = () => new Promise((resolve) => {
  if (!navigator.geolocation) { resolve({ problem: 'unavailable' }); return; }
  const giveUp = setTimeout(() => resolve({ problem: 'unavailable' }), 45000);
  const done = (result) => { clearTimeout(giveUp); resolve(result); };
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => done({ location: { lat: coords.latitude, lng: coords.longitude, accuracy: Math.min(10000, Math.round(coords.accuracy)) } }),
    (err) => done({ problem: err.code === 1 ? 'denied' : 'unavailable' }),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
  );
});

// Calendar helpers, on keys and UTC arithmetic so the browser's time zone can never move a day
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const pad = (n) => String(n).padStart(2, '0');
export const weekdayIndex = (key) => (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = Monday ... 6 = Sunday
export const shiftDay = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const shiftMonth = (month, n) => {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
};

// A note in sentence case with its full stop: "at a client meeting" -> "At a client meeting."
export const sentenceCase = (text) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const cased = t.charAt(0).toUpperCase() + t.slice(1).replace(/([.!?]\s+)([a-z])/g, (_, p, c) => p + c.toUpperCase());
  return /[.!?]$/.test(cased) ? cased : `${cased}.`;
};

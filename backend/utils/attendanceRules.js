// The attendance rules as pure functions: no database, no clock of their own, no environment. Dates are IST date keys
// ('YYYY-MM-DD'); instants are Dates. Every screen and report must get a day's status from getDayStatus.
const { isWorkingDay } = require('./leaveDays');
const { getHoliday } = require('../services/holidays');
const { todayKey, istDayRange } = require('./istDate');

const EARTH_RADIUS_METERS = 6371000;
const LEGACY_AUTO_MINUTES = 540; // what a day from before the automatic check-out counts when nobody checked out
const DAILY_CAP_MINUTES = 540;
const rad = (deg) => (deg * Math.PI) / 180;

// Great-circle distance in metres between two { lat, lng } points.
function haversineMeters(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

const roundCoordinate = (n) => Math.round(n * 1e5) / 1e5;

// Decides one punch. A punch is never refused here: what can't be confirmed is recorded as unverified, with flags.
// Returns the fields to store, without `at` and `note`.
function evaluatePunch({ mode, location, policy }) {
  const has = !!location && Number.isFinite(location.lat) && Number.isFinite(location.lng);
  const where = has ? {
    lat: roundCoordinate(location.lat),
    lng: roundCoordinate(location.lng),
    ...(Number.isFinite(location.accuracy) ? { accuracy: Math.round(location.accuracy) } : {})
  } : {};
  // Remote or working from home: the location is recorded if given, but not checked. No distance is worked out, so how far
  // someone's home is from the office is never stored.
  if (mode !== 'office') return { ...where, verified: true, flags: [] };

  const out = { ...where };
  const flags = [];
  const office = policy.office;
  if (!has || !office) flags.push('NO_LOCATION');
  else {
    // Whole metres for both the check and the screen, so "300 m" never shows as outside a 300 m radius
    out.distanceMeters = Math.round(haversineMeters(where, office));
    if (out.distanceMeters > policy.radiusMeters) flags.push('OUTSIDE_GEOFENCE');
    if (!(location.accuracy <= policy.maxAccuracyMeters)) flags.push('LOW_ACCURACY'); // also when accuracy is missing
  }
  return { ...out, verified: flags.length === 0, flags };
}

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
// Whole seconds from midnight IST of `date` to an instant, so 09:45:00.9 still counts as 09:45:00.
const secondsInto = (date, at) => Math.floor((new Date(at) - istDayRange(date).start) / 1000);

// Whole minutes between check-in and check-out, or null when either is missing (never guessed).
function workedMinutes(record) {
  if (!record || !record.checkIn || !record.checkOut) return null;
  return Math.max(0, Math.floor((new Date(record.checkOut.at) - new Date(record.checkIn.at)) / 60000));
}

// The instant the working day ends on an IST date
const dayEnd = (date, policy) => new Date(istDayRange(date).start.getTime() + toMinutes(policy.workEnd) * 60000);

// The record as it stands at `now`: once the working day is over, someone still checked in counts as checked out at its end,
// even before the scheduled job has stored it (services/attendance.js closeOpenDays). Only for days from
// `policy.autoCheckOutFrom` on: earlier days keep the figures they had.
function closedRecord(record, { date, policy, now = new Date() }) {
  if (!record || !record.checkIn || record.checkOut) return record;
  if (date < (policy.autoCheckOutFrom || todayKey(now))) return record;
  const end = dayEnd(date, policy);
  if (now < end || new Date(record.checkIn.at) >= end) return record;
  return { ...record, checkOut: { at: end, auto: true, verified: true, flags: [] } };
}

// The status of one person's day: { status, tags, minutes, extraMinutes, holiday?, autoCheckOut? }. The first matching rule wins.
// `minutes` is what counts, never more than the daily cap. Time beyond the cap is `extraMinutes`: it is shown for information,
// is not part of the hours, and nothing turns it into overtime, pay or leave.
// A day off or approved leave counts no hours, even if there are punches on it (check-in is refused on those days, so these
// are older records or leave approved afterwards). The punches stay on the record.
// `onLeave` is true when an approved leave covers the date (pending leave does not count). Callers get it, together with the
// record, from loadDays in services/attendance.js, so no screen can forget the leave and call someone absent.
// `wfh` is true when the person may work from home that day (an approved request or a declared day), even if that was decided
// after they checked in. Where they were is then not in question, so the day is not tagged as unverified.
function getDayStatus(user, date, { record: stored, onLeave = false, wfh = false, policy, now = new Date() }) {
  const today = todayKey(now);
  const record = closedRecord(stored, { date, policy, now });
  const checkedIn = !!(record && record.checkIn);
  const none = { minutes: null, extraMinutes: 0 };

  if (!isWorkingDay(date)) {
    const holiday = getHoliday(date);
    return { status: 'day_off', tags: [], ...none, ...(holiday ? { holiday: holiday.name } : {}) };
  }
  if (onLeave) return { status: 'on_leave', tags: [], ...none };
  if (!policy.startDate || date < policy.startDate || (user.createdAt && date < todayKey(new Date(user.createdAt)))) {
    return { status: 'not_tracked', tags: [], ...none };
  }
  const tags = [];
  if (checkedIn) {
    const legacyOpen = !record.checkOut && date < today;
    const auto = legacyOpen || !!record.checkOut?.auto;
    const worked = legacyOpen ? LEGACY_AUTO_MINUTES : workedMinutes(record);
    const cap = policy.dailyCapMinutes || DAILY_CAP_MINUTES;
    if (secondsInto(date, record.checkIn.at) > (toMinutes(policy.workStart) + policy.graceMinutes) * 60) tags.push('late');
    // The last minute of the day is not early: at the end itself the check-out is automatic
    if (!auto && record.checkOut && new Date(record.checkOut.at) < dayEnd(date, policy) - 60000) tags.push('left_early');
    if (auto) tags.push('auto_checked_out');
    if (!wfh && [record.checkIn, record.checkOut].some((p) => p && p.flags && p.flags.length)) tags.push('unverified');
    return {
      status: record.mode === 'wfh' || (wfh && record.mode === 'office') ? 'wfh' : 'present',
      tags,
      minutes: worked == null ? null : Math.min(worked, cap),
      extraMinutes: worked == null ? 0 : Math.max(0, worked - cap),
      ...(auto ? { autoCheckOut: true } : {})
    };
  }
  if (wfh && date >= today) tags.push('wfh_day'); // planned; whether they worked is known once they check in
  if (date > today) return { status: 'upcoming', tags, ...none };
  if (date === today && now < dayEnd(date, policy)) return { status: 'not_checked_in_yet', tags, ...none };
  return { status: 'absent', tags: [], ...none };
}

module.exports = { haversineMeters, roundCoordinate, evaluatePunch, workedMinutes, closedRecord, dayEnd, getDayStatus, toMinutes };

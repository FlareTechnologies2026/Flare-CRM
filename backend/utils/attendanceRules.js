// The attendance rules as pure functions: no database, no clock of their own, no environment. Dates are IST date keys
// ('YYYY-MM-DD'); instants are Dates. Every screen and report must get a day's status from getDayStatus.
const net = require('net');
const { isWorkingDay } = require('./leaveDays');
const { getHoliday } = require('../services/holidays');
const { todayKey, istDayRange } = require('./istDate');

const EARTH_RADIUS_METERS = 6371000;
const AUTO_CHECK_OUT_MINUTES = 540; // what a day counts when nobody checked out
const rad = (deg) => (deg * Math.PI) / 180;

// Great-circle distance in metres between two { lat, lng } points.
function haversineMeters(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

const roundCoordinate = (n) => Math.round(n * 1e5) / 1e5;

// '::ffff:1.2.3.4' (an IPv4 client on an IPv6 socket) -> '1.2.3.4'
const normalizeIp = (ip) => String(ip || '').trim().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
const family = (ip) => ({ 4: 'ipv4', 6: 'ipv6' }[net.isIP(ip)]);

// BlockList compares addresses, not text, so every spelling of the same IPv6 address matches.
function ipInList(ip, list) {
  const clean = normalizeIp(ip);
  if (!family(clean)) return false;
  const allowed = new net.BlockList();
  for (const entry of (list || []).map(normalizeIp)) if (family(entry)) allowed.addAddress(entry, family(entry));
  return allowed.check(clean, family(clean));
}

// Decides one punch. A punch is never refused here: what can't be confirmed is recorded as unverified, with flags.
// Returns the fields to store, without `at` and `note`.
function evaluatePunch({ mode, location, ip, policy }) {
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
  if (policy.ipCheckEnabled) {
    out.ipMatched = ipInList(ip, policy.officeIps);
    if (out.ipMatched) flags.length = 0; // the office network confirms it, whatever GPS said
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

// Whole minutes worked at the office after the end of the working day, or 0. For information only: they are already part of the
// worked minutes and are never counted as overtime. A day from home or remote, or without a real check-out, has none.
function extraMinutes(record, { date, wfh = false, policy }) {
  if (wfh || !record || record.mode !== 'office' || !record.checkIn || !record.checkOut) return 0;
  const end = istDayRange(date).start.getTime() + toMinutes(policy.workEnd) * 60000;
  return Math.max(0, Math.floor((new Date(record.checkOut.at) - Math.max(end, new Date(record.checkIn.at))) / 60000));
}

// The status of one person's day: { status, tags, minutes, holiday?, autoCheckOut? }. The first matching rule wins.
// A past day with a check-in and no check-out is closed automatically at 12:00 AM IST: it counts 9 hours and has
// `autoCheckOut`. This is worked out here and never stored, so a corrected check-out simply replaces it.
// `onLeave` is true when an approved leave covers the date (pending leave does not count). Callers get it, together with the
// record, from loadDays in services/attendance.js, so no screen can forget the leave and call someone absent.
// `wfh` is true when the person may work from home that day (an approved request or a declared day), even if that was decided
// after they checked in. Where they were is then not in question, so the day is not tagged as unverified.
function getDayStatus(user, date, { record, onLeave = false, wfh = false, policy, now = new Date() }) {
  const today = todayKey(now);
  const checkedIn = !!(record && record.checkIn);
  const autoCheckOut = checkedIn && !record.checkOut && date < today;
  const minutes = autoCheckOut ? AUTO_CHECK_OUT_MINUTES : workedMinutes(record);
  const auto = autoCheckOut ? { autoCheckOut } : {};
  const tags = [];
  const addPunchTags = () => {
    if (date < today && !record.checkOut) tags.push('missed_check_out');
    if (!wfh && [record.checkIn, record.checkOut].some((p) => p && p.flags && p.flags.length)) tags.push('unverified');
  };

  if (!isWorkingDay(date)) {
    if (checkedIn) { tags.push('worked_day_off'); addPunchTags(); }
    const holiday = getHoliday(date);
    return { status: 'day_off', tags, minutes, ...auto, ...(holiday ? { holiday: holiday.name } : {}) };
  }
  if (onLeave) {
    if (checkedIn) { tags.push('worked_on_leave'); addPunchTags(); }
    return { status: 'on_leave', tags, minutes, ...auto };
  }
  if (!policy.startDate || date < policy.startDate || (user.createdAt && date < todayKey(new Date(user.createdAt)))) {
    return { status: 'not_tracked', tags, minutes: null };
  }
  if (checkedIn) {
    if (secondsInto(date, record.checkIn.at) > (toMinutes(policy.workStart) + policy.graceMinutes) * 60) tags.push('late');
    if (record.checkOut && secondsInto(date, record.checkOut.at) < toMinutes(policy.workEnd) * 60) tags.push('left_early');
    addPunchTags();
    return { status: record.mode === 'wfh' || (wfh && record.mode === 'office') ? 'wfh' : 'present', tags, minutes, ...auto };
  }
  if (wfh && date >= today) tags.push('wfh_day'); // planned; whether they worked is known once they check in
  if (date > today) return { status: 'upcoming', tags, minutes: null };
  if (date === today && secondsInto(date, now) < toMinutes(policy.workEnd) * 60) return { status: 'not_checked_in_yet', tags, minutes: null };
  return { status: 'absent', tags: [], minutes: null };
}

module.exports = { haversineMeters, roundCoordinate, normalizeIp, ipInList, evaluatePunch, workedMinutes, extraMinutes, getDayStatus, toMinutes };

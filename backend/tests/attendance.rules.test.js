// Attendance rules as pure functions: the location check, the office network check and the status of a day. No database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluatePunch, extraMinutes, getDayStatus, haversineMeters, ipInList, normalizeIp, workedMinutes } = require('../utils/attendanceRules');
const { POLICY_DEFAULTS } = require('../services/attendance');

const OFFICE = { name: 'Office', lat: 12.9716, lng: 77.5946 };
const policy = { ...POLICY_DEFAULTS, startDate: '2027-02-01', office: OFFICE };
const north = (m) => ({ lat: OFFICE.lat + (m / 6371000) * (180 / Math.PI), lng: OFFICE.lng });
const punch = (meters, accuracy = 20, over = {}) => evaluatePunch({ mode: 'office', location: { ...north(meters), accuracy }, policy, ...over });

// ---- location ---------------------------------------------------------------------------------------------------

test('distance: zero at the same point, and right over a known distance', () => {
  assert.equal(haversineMeters(OFFICE, OFFICE), 0);
  const km = haversineMeters({ lat: 12.9716, lng: 77.5946 }, { lat: 13.0827, lng: 80.2707 }) / 1000; // Bengaluru to Chennai
  assert.ok(km > 288 && km < 292, `got ${km}`);
});

test('office punch: inside and on the 300 m edge are verified, 302 m is outside', () => {
  const inside = punch(42);
  assert.deepEqual([inside.verified, inside.flags, inside.distanceMeters], [true, [], 42]);
  const edge = punch(300);
  assert.deepEqual([edge.verified, edge.distanceMeters], [true, 300]);
  const outside = punch(302);
  assert.equal(outside.verified, false);
  assert.deepEqual(outside.flags, ['OUTSIDE_GEOFENCE']);
});

test('office punch: accuracy of 150 m passes; worse or missing accuracy is flagged', () => {
  assert.equal(punch(10, 150).verified, true);
  assert.deepEqual(punch(10, 151).flags, ['LOW_ACCURACY']);
  assert.deepEqual(punch(10, undefined, { location: north(10) }).flags, ['LOW_ACCURACY']);
  assert.deepEqual(punch(1000, 900).flags, ['OUTSIDE_GEOFENCE', 'LOW_ACCURACY']);
});

test('office punch without a location is accepted and flagged', () => {
  const p = evaluatePunch({ mode: 'office', location: null, policy });
  assert.deepEqual([p.verified, p.flags, p.distanceMeters, p.lat], [false, ['NO_LOCATION'], undefined, undefined]);
});

test('coordinates are rounded to 5 decimals', () => {
  const p = evaluatePunch({ mode: 'office', location: { lat: 12.97161234, lng: 77.59468765, accuracy: 12.7 }, policy });
  assert.deepEqual([p.lat, p.lng, p.accuracy], [12.97161, 77.59469, 13]);
});

test('office network: off by default; when on, a matching address verifies even without GPS', () => {
  const ips = { ipCheckEnabled: true, officeIps: ['203.0.113.7', '2001:db8::1'] };
  const none = { mode: 'office', location: null, ip: '203.0.113.7' };
  const off = evaluatePunch({ ...none, policy: { ...policy, officeIps: ips.officeIps } });
  assert.deepEqual([off.verified, off.ipMatched], [false, undefined]);
  const on = { ...policy, ...ips };
  assert.deepEqual(evaluatePunch({ ...none, policy: on }), { verified: true, flags: [], ipMatched: true });
  const far = punch(5000, 20, { policy: on, ip: '203.0.113.7' });
  assert.deepEqual([far.verified, far.distanceMeters], [true, 5000]);
  const wrong = evaluatePunch({ ...none, ip: '198.51.100.1', policy: on });
  assert.deepEqual([wrong.verified, wrong.flags, wrong.ipMatched], [false, ['NO_LOCATION'], false]);
  assert.equal(punch(10, 20, { policy: on, ip: '198.51.100.1' }).verified, true); // GPS alone is enough
});

test('IP addresses are compared as addresses, not as text', () => {
  assert.equal(normalizeIp('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(ipInList('::ffff:203.0.113.7', ['203.0.113.7']), true);
  assert.equal(ipInList('2001:0db8:0:0:0:0:0:1', ['2001:db8::1']), true);
  assert.equal(ipInList('203.0.113.70', ['203.0.113.7']), false);
  assert.equal(ipInList(undefined, ['203.0.113.7']), false);
  assert.equal(ipInList('203.0.113.7', []), false);
});

test('remote and WFH punches are always verified; the location is kept but no distance is worked out', () => {
  for (const mode of ['remote', 'wfh']) {
    const far = evaluatePunch({ mode, location: { lat: 28.6139, lng: 77.209, accuracy: 5000 }, ip: '198.51.100.1', policy: { ...policy, ipCheckEnabled: true, officeIps: ['203.0.113.7'] } });
    assert.deepEqual(far, { lat: 28.6139, lng: 77.209, accuracy: 5000, verified: true, flags: [] });
    assert.deepEqual(evaluatePunch({ mode, location: null, policy }), { verified: true, flags: [] });
  }
});

// ---- day status -------------------------------------------------------------------------------------------------

const user = { createdAt: new Date('2026-01-01T00:00:00Z') };
const DAY = '2027-02-08'; // a Monday
const ist = (date, time) => new Date(`${date}T${time}+05:30`);
const ok = (at) => ({ at, verified: true, flags: [] });
const rec = (inTime, outTime, over = {}) => ({ mode: 'office', ...(inTime ? { checkIn: ok(ist(DAY, inTime)) } : {}), ...(outTime ? { checkOut: ok(ist(DAY, outTime)) } : {}), ...over });
const later = ist('2027-02-20', '12:00:00');
const status = (date, record, now = later, over = {}) => getDayStatus(user, date, { record, now, policy: { ...policy, ...over } });

test('late: 09:45:00 is on time, 09:45:01 is late', () => {
  assert.deepEqual(status(DAY, rec('09:45:00', '18:30:00')).tags, []);
  assert.deepEqual(status(DAY, rec('09:45:00.900', '18:30:00')).tags, []);
  assert.deepEqual(status(DAY, rec('09:45:01', '18:30:00')).tags, ['late']);
  assert.deepEqual(status(DAY, rec('09:45:01', '18:30:00'), later, { graceMinutes: 30 }).tags, []);
});

test('left early: 18:29:59 is early, 18:30:00 is not', () => {
  assert.deepEqual(status(DAY, rec('09:30:00', '18:29:59')).tags, ['left_early']);
  assert.deepEqual(status(DAY, rec('09:30:00', '18:30:00')).tags, []);
});

test('hours are whole minutes, and unknown (never guessed) without a check-out', () => {
  assert.equal(status(DAY, rec('09:30:30', '18:30:00')).minutes, 539);
  assert.equal(workedMinutes(rec('09:30:00', '18:30:00')), 540);
  assert.equal(workedMinutes(rec('09:30:00')), null);
  assert.equal(workedMinutes(null), null);
});

test('missed check-out: only once the day is over', () => {
  const past = status(DAY, rec('09:30:00'));
  assert.deepEqual([past.status, past.tags, past.minutes, past.autoCheckOut], ['present', ['missed_check_out'], 540, true]);
  assert.deepEqual(status(DAY, rec('09:30:00'), ist(DAY, '23:59:59')).tags, []);
  assert.deepEqual(status(DAY, rec('09:30:00'), ist('2027-02-09', '00:00:00')).tags, ['missed_check_out']);
});

test('a flagged punch tags the day as unverified', () => {
  const r = rec('09:30:00', '18:30:00');
  r.checkOut = { ...r.checkOut, verified: false, flags: ['NO_LOCATION'] };
  assert.deepEqual(status(DAY, r).tags, ['unverified']);
});

test('no check-in: not yet until 18:30 today, then absent; future days are upcoming', () => {
  assert.equal(status(DAY, null, ist(DAY, '18:29:59')).status, 'not_checked_in_yet');
  assert.equal(status(DAY, null, ist(DAY, '18:30:00')).status, 'absent');
  assert.equal(status(DAY, null).status, 'absent');
  assert.equal(status('2027-02-22', null).status, 'upcoming');
});

test('Sundays and company holidays are days off, whatever else is true; a punch is shown as worked on a day off', () => {
  assert.equal(status('2027-02-14', null).status, 'day_off'); // a Sunday
  const holiday = require('../services/holidays').getHolidays(2027).find((h) => new Date(`${h.date}T00:00:00Z`).getUTCDay() !== 0);
  const h = status(holiday.date, null, ist('2027-12-31', '12:00:00'));
  assert.deepEqual([h.status, h.holiday], ['day_off', holiday.name]);
  const worked = getDayStatus(user, '2027-02-14', { policy, now: later, record: { mode: 'office', checkIn: ok(ist('2027-02-14', '11:00:00')), checkOut: ok(ist('2027-02-14', '13:00:00')) } });
  assert.deepEqual([worked.status, worked.tags, worked.minutes], ['day_off', ['worked_day_off'], 120]); // never late or early
});

test('approved leave: after days off, before everything else; a punch is tagged but never late or early', () => {
  const onLeave = (date, record = null, now = later) => getDayStatus(user, date, { record, onLeave: true, policy, now });
  assert.deepEqual(onLeave(DAY), { status: 'on_leave', tags: [], minutes: null });
  assert.equal(onLeave('2027-02-14').status, 'day_off'); // a Sunday inside the leave
  assert.equal(onLeave('2027-01-30').status, 'on_leave'); // before the start date
  assert.equal(onLeave('2027-02-22').status, 'on_leave'); // still to come
  assert.equal(onLeave(DAY, null, ist(DAY, '10:00:00')).status, 'on_leave');
  assert.deepEqual(onLeave(DAY, rec('11:00:00', '13:00:00')), { status: 'on_leave', tags: ['worked_on_leave'], minutes: 120 });
  assert.deepEqual(onLeave(DAY, rec('11:00:00')).tags, ['worked_on_leave', 'missed_check_out']);
});

test('days before the start date, or before the person joined, are not tracked', () => {
  assert.equal(status('2027-01-30', null).status, 'not_tracked'); // a Saturday before 1 Feb
  assert.equal(status(DAY, null, later, { startDate: null }).status, 'not_tracked');
  const joined = { createdAt: ist('2027-02-10', '00:30:00') }; // still 9 February in UTC
  assert.equal(getDayStatus(joined, '2027-02-09', { record: null, policy, now: later }).status, 'not_tracked');
  assert.equal(getDayStatus(joined, '2027-02-10', { record: null, policy, now: later }).status, 'absent');
});

test('a day allowed as WFH: planned days are marked, a check-in makes it WFH and it is never unverified', () => {
  const wfh = (date, record, now = later) => getDayStatus(user, date, { record, wfh: true, policy, now });
  assert.deepEqual([wfh('2027-02-22', null).status, wfh('2027-02-22', null).tags], ['upcoming', ['wfh_day']]);
  assert.deepEqual(wfh(DAY, null, ist(DAY, '10:00:00')).tags, ['wfh_day']);
  assert.deepEqual([wfh(DAY, null).status, wfh(DAY, null).tags], ['absent', []]);
  const r = rec('10:00:00', '18:30:00');
  r.checkIn = { ...r.checkIn, verified: false, flags: ['OUTSIDE_GEOFENCE'] };
  assert.deepEqual([wfh(DAY, r).status, wfh(DAY, r).tags], ['wfh', ['late']]);
  assert.equal(wfh(DAY, { ...r, mode: 'remote' }).status, 'present'); // remote staff stay as they are
});

test('a WFH day shows as WFH, with the same late rule; a remote day shows as present', () => {
  const w = status(DAY, rec('10:00:00', '18:30:00', { mode: 'wfh' }));
  assert.deepEqual([w.status, w.tags], ['wfh', ['late']]);
  assert.deepEqual(status(DAY, rec('10:00:00', '18:30:00', { mode: 'remote' })).status, 'present');
});

test('automatic check-out: from 12:00 AM IST the day counts 9 hours, whenever the check-in was, and is never left early', () => {
  const open = status(DAY, rec('09:30:00'), ist(DAY, '23:59:59.999'));
  assert.deepEqual([open.minutes, open.autoCheckOut], [null, undefined]);
  const closed = status(DAY, rec('09:30:00'), ist('2027-02-09', '00:00:00')); // still 8 February in UTC
  assert.deepEqual([closed.minutes, closed.autoCheckOut], [540, true]);
  const night = status(DAY, rec('23:59:00'));
  assert.deepEqual([night.tags, night.minutes], [['late', 'missed_check_out'], 540]);
  const real = status(DAY, rec('09:30:00', '10:30:00'));
  assert.deepEqual([real.minutes, real.autoCheckOut, real.tags], [60, undefined, ['left_early']]);
  assert.equal(status(DAY, null).autoCheckOut, undefined);
});

test('automatic check-out also counts on a day off and on leave, but not before attendance is tracked', () => {
  const sunday = getDayStatus(user, '2027-02-14', { policy, now: later, record: { mode: 'office', checkIn: ok(ist('2027-02-14', '11:00:00')) } });
  assert.deepEqual([sunday.status, sunday.tags, sunday.minutes, sunday.autoCheckOut], ['day_off', ['worked_day_off', 'missed_check_out'], 540, true]);
  const leave = getDayStatus(user, DAY, { record: rec('11:00:00'), onLeave: true, policy, now: later });
  assert.deepEqual([leave.status, leave.minutes, leave.autoCheckOut], ['on_leave', 540, true]);
  const untracked = status(DAY, rec('09:30:00'), later, { startDate: null });
  assert.deepEqual([untracked.minutes, untracked.autoCheckOut], [null, undefined]);
});

test('extra time: only office time after the end of the working day, with a real check-out', () => {
  const day = '2027-02-08';
  const p = { workEnd: '18:30' };
  const r = (from, to, mode = 'office') => ({ mode, checkIn: { at: new Date(`${day}T${from}+05:30`) }, ...(to ? { checkOut: { at: new Date(`${day}T${to}+05:30`) } } : {}) });
  const extra = (record, wfh) => extraMinutes(record, { date: day, wfh, policy: p });
  assert.equal(extra(r('09:30:00', '18:30:59')), 0);
  assert.equal(extra(r('09:30:00', '18:31:00')), 1);
  assert.equal(extra(r('09:30:00', '20:00:00')), 90);
  assert.equal(extra(r('19:00:00', '20:00:00')), 60); // came in after the working day
  assert.equal(extra(r('09:30:00', '17:00:00')), 0);
  assert.equal(extra(r('09:30:00', '20:00:00', 'remote')), 0);
  assert.equal(extra(r('09:30:00', '20:00:00', 'wfh')), 0);
  assert.equal(extra(r('09:30:00', '20:00:00'), true), 0);
  assert.equal(extra(r('09:30:00')), 0);
  assert.equal(extra(null), 0);
});

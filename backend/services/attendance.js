// Attendance: the policy, check-in and check-out, a person's own day and month, and everyone's day for managers.
// Controllers stay thin and call this.
// The decisions (is this punch at the office, was it late) are pure functions in utils/attendanceRules.js.
// Importing this file has no side effects. Never log coordinates or IP addresses: ids and outcomes only.
const AttendanceDay = require('../models/AttendanceDay');
const AttendancePolicy = require('../models/AttendancePolicy');
const Leave = require('../models/Leave');
const User = require('../models/User');
const { loadWfh, isWfhDay } = require('./attendanceWfh');
const { AppError } = require('../middleware/errorHandler');
const { evaluatePunch, extraMinutes, getDayStatus, haversineMeters, normalizeIp, roundCoordinate, toMinutes } = require('../utils/attendanceRules');
const { locationCleanupEnabled } = require('../utils/featureFlags');
const { todayKey, monthKeyOf, addDays, keyToStoredDate, storedDateToKey } = require('../utils/istDate');

const POLICY_ID = 'default';
const POLICY_DEFAULTS = Object.freeze({
  startDate: null, office: null, radiusMeters: 300, maxAccuracyMeters: 150,
  workStart: '09:30', workEnd: '18:30', graceMinutes: 15, correctionWindowDays: 7,
  ipCheckEnabled: false, officeIps: [], locationRetentionDays: 90
});
const POLICY_KEYS = Object.keys(POLICY_DEFAULTS);
const SECRET_KEYS = ['office', 'officeIps']; // superadmin only

const fail = (message, status, errorCode) => {
  const err = new AppError(message, status);
  if (errorCode) err.errorCode = errorCode;
  return err;
};

// ---- policy -----------------------------------------------------------------------------------------------------

async function getPolicy() {
  const row = await AttendancePolicy.findById(POLICY_ID).lean();
  const out = { ...POLICY_DEFAULTS };
  if (row) for (const key of POLICY_KEYS) if (row[key] != null) out[key] = row[key];
  return { ...out, updatedAt: row ? row.updatedAt : null };
}

// What a viewer may see of the policy: where the office is and its IP addresses are for the superadmin only.
function presentPolicy(policy, viewer, ip) {
  if (viewer.role === 'superadmin') return { ...policy, enabled: !!policy.startDate, yourIp: normalizeIp(ip) };
  const out = { ...policy, enabled: !!policy.startDate };
  for (const key of SECRET_KEYS) delete out[key];
  return out;
}

// Saves part of the policy (superadmin only, enforced by the route). `startDate: null` switches the feature off; recorded
// days are kept. Returns the new policy and a before/after for the audit log that holds no coordinates or addresses.
async function setPolicy(patch, user, now = new Date()) {
  const before = await getPolicy();
  const set = {};
  const unset = {};
  for (const key of POLICY_KEYS) {
    if (patch[key] === undefined) continue;
    if (key === 'startDate' && patch[key] === null) unset[key] = 1;
    else set[key] = patch[key];
  }
  if (set.office) set.office = { name: set.office.name || 'Office', lat: roundCoordinate(set.office.lat), lng: roundCoordinate(set.office.lng) };
  if (set.officeIps) set.officeIps = [...new Set(set.officeIps.map(normalizeIp))];

  const next = { ...before, ...set, ...(unset.startDate ? { startDate: null } : {}) };
  if (toMinutes(next.workEnd) <= toMinutes(next.workStart)) throw fail('The end of the working day must be after its start.', 400, 'INVALID_HOURS');
  if (next.ipCheckEnabled && !next.officeIps.length) throw fail('Add at least one office IP address before switching on the IP check.', 400, 'OFFICE_IPS_REQUIRED');
  if (next.startDate && !next.office) throw fail('Set the office location before choosing a start date.', 400, 'OFFICE_REQUIRED');
  // A start date in the past would count people as missing on days when they had no way to check in.
  if (next.startDate && next.startDate !== before.startDate && next.startDate < todayKey(now)) throw fail('The start date cannot be in the past.', 400, 'START_IN_PAST');

  await AttendancePolicy.updateOne(
    { _id: POLICY_ID },
    { $set: { ...set, updatedBy: user._id }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { upsert: true, runValidators: true }
  );
  const policy = await getPolicy();
  const forAudit = (p) => ({ ...Object.fromEntries(POLICY_KEYS.filter((k) => !SECRET_KEYS.includes(k)).map((k) => [k, p[k]])), officeSet: !!p.office, officeIpCount: p.officeIps.length });
  const officeMovedMeters = before.office && policy.office ? Math.round(haversineMeters(before.office, policy.office)) : null;
  return { policy, audit: { before: forAudit(before), after: forAudit(policy), officeMovedMeters } };
}

// A dry run for the settings page: what would a check-in from here say? Records nothing, and works while the feature is off.
async function testLocation({ location, ip }) {
  const policy = await getPolicy();
  if (!policy.office) throw fail('Save the office location first.', 400, 'OFFICE_REQUIRED');
  const { verified, flags, distanceMeters, accuracy, ipMatched } = evaluatePunch({ mode: 'office', location, ip, policy });
  return { verified, flags, distanceMeters, accuracy, ipMatched, radiusMeters: policy.radiusMeters };
}

// ---- punches ----------------------------------------------------------------------------------------------------

function assertOpen(policy, today) {
  if (!policy.startDate) throw fail('Attendance is not switched on.', 403, 'ATTENDANCE_OFF');
  if (today < policy.startDate) throw fail('Attendance has not started yet.', 403, 'ATTENDANCE_OFF');
}

// How the person works on a day; `wfh` says whether that day is a WFH day for them (services/attendanceWfh.js).
const modeFor = (user, wfh) => (user.workMode === 'remote' ? 'remote' : wfh ? 'wfh' : 'office');

const buildPunch = ({ mode, location, ip, policy, note, now }) => ({ at: now, ...evaluatePunch({ mode, location, ip, policy }), ...(note ? { note } : {}) });
const entry = (action, user, now) => ({ at: now, by: user._id, action });

// Both punches are one conditional write, so a double tap or two devices can never record two.
async function checkIn({ user, location, note, ip, now = new Date() }) {
  const policy = await getPolicy();
  const date = todayKey(now);
  assertOpen(policy, date);
  const mode = modeFor(user, await isWfhDay(user._id, date));
  const punch = buildPunch({ mode, location, ip, policy, note, now });
  try {
    return await AttendanceDay.findOneAndUpdate(
      { user: user._id, date, checkIn: { $exists: false } },
      { $set: { mode, checkIn: punch }, $push: { history: entry('checked_in', user, now) } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    // The day already has a check-in: the filter missed it and the unique { user, date } index refused a second document
    if (err && err.code === 11000) throw fail('You have already checked in today.', 409, 'ALREADY_CHECKED_IN');
    throw err;
  }
}

async function checkOut({ user, location, note, ip, now = new Date() }) {
  const policy = await getPolicy();
  const date = todayKey(now);
  assertOpen(policy, date);
  const day = await AttendanceDay.findOne({ user: user._id, date }).lean();
  if (!day || !day.checkIn) throw fail('You have not checked in today.', 409, 'NOT_CHECKED_IN');
  // The mode stays as it was at check-in, but if WFH was allowed since then, the location is no longer checked either
  const mode = day.mode === 'office' ? modeFor({}, await isWfhDay(user._id, date)) : day.mode;
  const updated = await AttendanceDay.findOneAndUpdate(
    { _id: day._id, checkIn: { $exists: true }, checkOut: { $exists: false } },
    { $set: { checkOut: buildPunch({ mode, location, ip, policy, note, now }) }, $push: { history: entry('checked_out', user, now) } },
    { new: true, runValidators: true }
  );
  if (!updated) throw fail('You have already checked out today.', 409, 'ALREADY_CHECKED_OUT');
  return updated;
}

// Explains one of today's flagged punches, once. The result of a punch is only known after it is recorded, so the note comes
// after. Times, location and flags cannot be changed here.
async function addNote({ user, punch, note, now = new Date() }) {
  const date = todayKey(now);
  assertOpen(await getPolicy(), date);
  const updated = await AttendanceDay.findOneAndUpdate(
    { user: user._id, date, [`${punch}.verified`]: false, [`${punch}.note`]: { $exists: false } },
    { $set: { [`${punch}.note`]: note }, $push: { history: entry('note_added', user, now) } },
    { new: true, runValidators: true }
  );
  if (!updated) throw fail('A note can be added once, to one of today\'s flagged punches.', 409, 'NOTE_NOT_ALLOWED');
  return updated;
}

// ---- reading ----------------------------------------------------------------------------------------------------

const presentPunch = (p) => (p ? {
  at: p.at, verified: p.verified, flags: p.flags || [], lat: p.lat, lng: p.lng, accuracy: p.accuracy,
  distanceMeters: p.distanceMeters, ipMatched: p.ipMatched, note: p.note, ...(p.corrected ? { corrected: true } : {})
} : null);

// Everything a status depends on, for these people and dates (inclusive), read in bulk. Returns (user, date) ->
// { record, wfh, status, tags, minutes, extraMinutes, autoCheckOut, holiday? }. Every view goes through this.
async function loadDays({ users, from, to, policy, now }) {
  const ids = users.map((u) => u._id);
  const [records, leaves, isWfh] = await Promise.all([
    AttendanceDay.find({ user: { $in: ids }, date: { $gte: from, $lte: to } }).lean(),
    Leave.find({
      user: { $in: ids }, isActive: { $ne: false }, status: 'Approved',
      startDate: { $lt: keyToStoredDate(addDays(to, 1)) }, endDate: { $gte: keyToStoredDate(from) }
    }).select('user startDate endDate').lean(),
    loadWfh({ userIds: ids, from, to })
  ]);
  const recordOf = new Map(records.map((r) => [`${r.user}|${r.date}`, r]));
  const leavesOf = new Map();
  for (const l of leaves) {
    const id = String(l.user);
    if (!leavesOf.has(id)) leavesOf.set(id, []);
    leavesOf.get(id).push([storedDateToKey(l.startDate), storedDateToKey(l.endDate)]);
  }
  return (user, date) => {
    const record = recordOf.get(`${user._id}|${date}`) || null;
    const onLeave = (leavesOf.get(String(user._id)) || []).some(([start, end]) => start <= date && date <= end);
    const wfh = isWfh(user._id, date);
    const day = getDayStatus(user, date, { record, onLeave, wfh, policy, now });
    const extra = day.minutes == null ? 0 : extraMinutes(record, { date, wfh, policy });
    return { record, wfh, autoCheckOut: false, extraMinutes: extra, ...day };
  };
}

const nextAction = (record) => (!record || !record.checkIn ? 'check_in' : record.checkOut ? 'done' : 'check_out');

async function getToday({ user, now = new Date() }) {
  const policy = await getPolicy();
  const date = todayKey(now);
  if (!policy.startDate) return { enabled: false };
  const started = date >= policy.startDate;
  const [dayOf, earlier] = await Promise.all([
    loadDays({ users: [user], from: date, to: date, policy, now }),
    AttendanceDay.exists({ user: user._id })
  ]);
  const { record, wfh, ...status } = dayOf(user, date);
  return {
    enabled: true,
    started,
    startDate: policy.startDate,
    date,
    serverTime: now,
    mode: record ? record.mode : modeFor(user, wfh),
    ...status,
    checkIn: presentPunch(record && record.checkIn),
    checkOut: presentPunch(record && record.checkOut),
    next: started ? nextAction(record) : null,
    firstUse: !earlier, // the screen shows what is recorded, and why, before the first punch
    workStart: policy.workStart,
    workEnd: policy.workEnd,
    graceMinutes: policy.graceMinutes,
    correctionWindowDays: policy.correctionWindowDays,
    radiusMeters: policy.radiusMeters,
    ipCheckEnabled: policy.ipCheckEnabled,
    locationRetentionDays: policy.locationRetentionDays,
    locationCleanupEnabled: locationCleanupEnabled()
  };
}

// The first and last date of a month ('YYYY-MM')
const monthBounds = (month) => ({ first: `${month}-01`, last: addDays(`${monthKeyOf(addDays(`${month}-01`, 31))}-01`, -1) });

// Month totals, the same ones in My month and in the report. `present` includes the WFH days.
const newTotals = () => ({ present: 0, wfh: 0, late: 0, leftEarly: 0, missedCheckOut: 0, unverified: 0, absent: 0, onLeave: 0, workedDaysOff: 0, minutes: 0, extraMinutes: 0 });
function addToTotals(totals, { status, tags, minutes, extraMinutes: extra }) {
  if (status === 'present' || status === 'wfh') totals.present += 1;
  if (status === 'wfh') totals.wfh += 1;
  if (status === 'absent') totals.absent += 1;
  if (status === 'on_leave') totals.onLeave += 1; // approved leave later in the month is included
  if (tags.includes('late')) totals.late += 1;
  if (tags.includes('left_early')) totals.leftEarly += 1;
  if (tags.includes('missed_check_out')) totals.missedCheckOut += 1;
  if (tags.includes('unverified')) totals.unverified += 1;
  if (tags.includes('worked_day_off')) totals.workedDaysOff += 1;
  totals.minutes += minutes || 0;
  totals.extraMinutes += extra || 0; // already in minutes; shown separately, never as overtime
}

async function getMonth({ user, month, now = new Date() }) {
  const policy = await getPolicy();
  if (!policy.startDate) return { enabled: false };
  const key = month || monthKeyOf(todayKey(now));
  const { first, last } = monthBounds(key);
  const dayOf = await loadDays({ users: [user], from: first, to: last, policy, now });
  const totals = newTotals();
  const days = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const { record, wfh, ...s } = dayOf(user, date);
    days.push({ date, ...s, mode: record ? record.mode : null, checkIn: presentPunch(record && record.checkIn), checkOut: presentPunch(record && record.checkOut) });
    addToTotals(totals, s);
  }
  return { enabled: true, month: key, startDate: policy.startDate, days, totals };
}

// What a manager sees of someone else's punch: the result, not the coordinates.
const teamPunch = (p) => {
  if (!p) return null;
  const { lat, lng, accuracy, ...rest } = presentPunch(p);
  return rest;
};

const presentPerson = (u) => ({ _id: u._id, firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole, avatar: u.avatar, isActive: u.isActive });

// Who a view of these dates lists: active people who can check in (they hold attendance.mark themselves), plus anyone with a
// record on them, so a person who has left since still shows. A superadmin has every permission without being expected to
// check in, so they are listed only when they did.
async function listPeople({ from, to }) {
  const punched = await AttendanceDay.distinct('user', { date: { $gte: from, $lte: to } });
  return User.find({ isServiceAccount: { $ne: true }, $or: [{ _id: { $in: punched } }, { isActive: true, role: { $ne: 'superadmin' }, permissions: 'attendance.mark' }] })
    .select('firstName lastName jobRole avatar workMode isActive createdAt').sort({ firstName: 1, lastName: 1, _id: 1 }).lean();
}

// Everyone's day. `cannotCheckIn` counts the active people who are not listed, so a missing grant is noticed.
async function getTeamDay({ date: wanted, now = new Date() }) {
  const policy = await getPolicy();
  if (!policy.startDate) return { enabled: false };
  const today = todayKey(now);
  const date = wanted || today;
  const users = await listPeople({ from: date, to: date });
  const cannotCheckIn = await User.countDocuments({ _id: { $nin: users.map((u) => u._id) }, isServiceAccount: { $ne: true }, isActive: true, role: { $ne: 'superadmin' } });
  const dayOf = await loadDays({ users, from: date, to: date, policy, now });
  const people = users.map((user) => {
    const { record, wfh, ...s } = dayOf(user, date);
    return {
      user: presentPerson(user),
      ...s,
      // Without a record only today's mode is known: the setting may have changed since an earlier day
      mode: record ? record.mode : date === today ? modeFor(user, wfh) : null,
      checkIn: teamPunch(record && record.checkIn),
      checkOut: teamPunch(record && record.checkOut)
    };
  });
  return { enabled: true, date, today, startDate: policy.startDate, people, cannotCheckIn };
}

module.exports = { fail, modeFor, POLICY_DEFAULTS, getPolicy, presentPolicy, setPolicy, testLocation, checkIn, checkOut, addNote, getToday, getMonth, getTeamDay, loadDays, listPeople, monthBounds, newTotals, addToTotals, presentPerson, teamPunch };

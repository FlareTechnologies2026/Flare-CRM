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
const { closedRecord, dayEnd, evaluatePunch, getDayStatus, haversineMeters, roundCoordinate, toMinutes } = require('../utils/attendanceRules');
const { locationCleanupEnabled } = require('../utils/featureFlags');
const { isWorkingDay } = require('../utils/leaveDays');
const { todayKey, monthKeyOf, addDays, keyToStoredDate, storedDateToKey } = require('../utils/istDate');

const POLICY_ID = 'default';
const POLICY_DEFAULTS = Object.freeze({
  startDate: null, office: null, radiusMeters: 300, maxAccuracyMeters: 150,
  workStart: '09:30', workEnd: '18:30', graceMinutes: 15, correctionWindowDays: 7,
  dailyCapMinutes: 540, locationRetentionDays: 90, autoCheckOutFrom: null
});
const POLICY_KEYS = Object.keys(POLICY_DEFAULTS);
const SECRET_KEYS = ['office']; // superadmin only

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

// What a viewer may see of the policy: where the office is is for the superadmin only.
function presentPolicy(policy, viewer) {
  if (viewer.role === 'superadmin') return { ...policy, enabled: !!policy.startDate };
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

  const next = { ...before, ...set, ...(unset.startDate ? { startDate: null } : {}) };
  if (toMinutes(next.workEnd) <= toMinutes(next.workStart)) throw fail('The end of the working day must be after its start.', 400, 'INVALID_HOURS');
  if (next.startDate && !next.office) throw fail('Set the office location before choosing a start date.', 400, 'OFFICE_REQUIRED');
  // A start date in the past would count people as missing on days when they had no way to check in.
  if (next.startDate && next.startDate !== before.startDate && next.startDate < todayKey(now)) throw fail('The start date cannot be in the past.', 400, 'START_IN_PAST');

  await AttendancePolicy.updateOne(
    { _id: POLICY_ID },
    { $set: { ...set, updatedBy: user._id }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { upsert: true, runValidators: true }
  );
  const policy = await getPolicy();
  const forAudit = (p) => ({ ...Object.fromEntries(POLICY_KEYS.filter((k) => !SECRET_KEYS.includes(k)).map((k) => [k, p[k]])), officeSet: !!p.office });
  const officeMovedMeters = before.office && policy.office ? Math.round(haversineMeters(before.office, policy.office)) : null;
  return { policy, audit: { before: forAudit(before), after: forAudit(policy), officeMovedMeters } };
}

// A dry run for the settings page: what would a check-in from here say? Records nothing, and works while the feature is off.
async function testLocation({ location }) {
  const policy = await getPolicy();
  if (!policy.office) throw fail('Save the office location first.', 400, 'OFFICE_REQUIRED');
  const { verified, flags, distanceMeters, accuracy } = evaluatePunch({ mode: 'office', location, policy });
  return { verified, flags, distanceMeters, accuracy, radiusMeters: policy.radiusMeters };
}

// ---- punches ----------------------------------------------------------------------------------------------------

function assertOpen(policy, today) {
  if (!policy.startDate) throw fail('Attendance is not switched on.', 403, 'ATTENDANCE_OFF');
  if (today < policy.startDate) throw fail('Attendance has not started yet.', 403, 'ATTENDANCE_OFF');
}

// How the person works on a day; `wfh` says whether that day is a WFH day for them (services/attendanceWfh.js).
const modeFor = (user, wfh) => (user.workMode === 'remote' ? 'remote' : wfh ? 'wfh' : 'office');

const buildPunch = ({ mode, location, policy, note, now }) => ({ at: now, ...evaluatePunch({ mode, location, policy }), ...(note ? { note } : {}) });
const entry = (action, user, now) => ({ at: now, by: user._id, action });

// '18:30' -> '6:30 PM'
const clockText = (hhmm) => { const m = toMinutes(hhmm); return `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'AM' : 'PM'}`; };

// Approved leave covering one date. Pending leave does not count.
const onApprovedLeave = async (userId, date) => !!(await Leave.exists({
  user: userId, isActive: { $ne: false }, status: 'Approved',
  startDate: { $lt: keyToStoredDate(addDays(date, 1)) }, endDate: { $gte: keyToStoredDate(date) }
}));

// Stores the check-out of everyone still checked in once their working day has ended, at that end. Run by the scheduled
// leave tick. Safe to repeat and to run twice at once: each write only matches days that still have no check-out, and it
// catches up after a gap. Days from before the first run are left alone.
async function closeOpenDays(now = new Date()) {
  let policy = await getPolicy();
  if (!policy.startDate) return { closed: 0 };
  if (!policy.autoCheckOutFrom) {
    await AttendancePolicy.updateOne({ _id: POLICY_ID, autoCheckOutFrom: { $exists: false } }, { $set: { autoCheckOutFrom: todayKey(now) } });
    policy = await getPolicy();
  }
  const open = { checkIn: { $exists: true }, checkOut: { $exists: false } };
  const dates = await AttendanceDay.distinct('date', { ...open, date: { $gte: policy.autoCheckOutFrom, $lte: todayKey(now) } });
  let closed = 0;
  for (const date of dates) {
    const end = dayEnd(date, policy);
    if (now < end) continue;
    const res = await AttendanceDay.updateMany(
      { ...open, date, 'checkIn.at': { $lt: end } },
      { $set: { checkOut: { at: end, auto: true, verified: true, flags: [] } }, $push: { history: { at: now, action: 'auto_checked_out' } } }
    );
    closed += res.modifiedCount;
  }
  return { closed };
}

const dayEnded = (policy, message) => fail(`${message} at ${clockText(policy.workEnd)}.`, 409, 'DAY_ENDED');

// Both punches are one conditional write, so a double tap or two devices can never record two.
async function checkIn({ user, location, note, now = new Date() }) {
  const policy = await getPolicy();
  const date = todayKey(now);
  assertOpen(policy, date);
  if (!isWorkingDay(date)) throw fail('Today is a day off, so there is no check-in.', 400, 'DAY_OFF');
  if (await onApprovedLeave(user._id, date)) throw fail('You are on approved leave today.', 409, 'ON_LEAVE');
  if (now >= dayEnd(date, policy)) throw dayEnded(policy, 'The working day ended');
  const mode = modeFor(user, await isWfhDay(user._id, date));
  const punch = buildPunch({ mode, location, policy, note, now });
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

async function checkOut({ user, location, note, now = new Date() }) {
  const policy = await getPolicy();
  const date = todayKey(now);
  assertOpen(policy, date);
  const day = await AttendanceDay.findOne({ user: user._id, date }).lean();
  if (!day || !day.checkIn) throw fail('You have not checked in today.', 409, 'NOT_CHECKED_IN');
  if (now >= dayEnd(date, policy) && (!day.checkOut || day.checkOut.auto)) throw dayEnded(policy, 'You were checked out automatically');
  // The mode stays as it was at check-in, but if WFH was allowed since then, the location is no longer checked either
  const mode = day.mode === 'office' ? modeFor({}, await isWfhDay(user._id, date)) : day.mode;
  const updated = await AttendanceDay.findOneAndUpdate(
    { _id: day._id, checkIn: { $exists: true }, checkOut: { $exists: false } },
    { $set: { checkOut: buildPunch({ mode, location, policy, note, now }) }, $push: { history: entry('checked_out', user, now) } },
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
  distanceMeters: p.distanceMeters, note: p.note, ...(p.corrected ? { corrected: true } : {}), ...(p.auto ? { auto: true } : {})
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
    const record = closedRecord(recordOf.get(`${user._id}|${date}`) || null, { date, policy, now });
    const onLeave = (leavesOf.get(String(user._id)) || []).some(([start, end]) => start <= date && date <= end);
    const wfh = isWfh(user._id, date);
    return { record, wfh, autoCheckOut: false, ...getDayStatus(user, date, { record, onLeave, wfh, policy, now }) };
  };
}

// What the person can do now. Nothing on a day off or on leave without a check-in, or once the working day has ended.
const nextAction = (record, status, ended) => {
  if (record && record.checkIn) return record.checkOut ? 'done' : ended ? null : 'check_out';
  return ended || status === 'day_off' || status === 'on_leave' ? null : 'check_in';
};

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
    next: started ? nextAction(record, status.status, now >= dayEnd(date, policy)) : null,
    dayEnded: now >= dayEnd(date, policy),
    firstUse: !earlier, // the screen shows what is recorded, and why, before the first punch
    workStart: policy.workStart,
    workEnd: policy.workEnd,
    graceMinutes: policy.graceMinutes,
    correctionWindowDays: policy.correctionWindowDays,
    radiusMeters: policy.radiusMeters,
    dailyCapMinutes: policy.dailyCapMinutes,
    locationRetentionDays: policy.locationRetentionDays,
    locationCleanupEnabled: locationCleanupEnabled()
  };
}

// The first and last date of a month ('YYYY-MM')
const monthBounds = (month) => ({ first: `${month}-01`, last: addDays(`${monthKeyOf(addDays(`${month}-01`, 31))}-01`, -1) });

// Month totals, the same ones in My month and in the report. `present` includes the WFH days.
const newTotals = () => ({ present: 0, wfh: 0, late: 0, leftEarly: 0, autoCheckedOut: 0, unverified: 0, absent: 0, onLeave: 0, minutes: 0, extraMinutes: 0 });
function addToTotals(totals, { status, tags, minutes, extraMinutes: extra }) {
  if (status === 'present' || status === 'wfh') totals.present += 1;
  if (status === 'wfh') totals.wfh += 1;
  if (status === 'absent') totals.absent += 1;
  if (status === 'on_leave') totals.onLeave += 1; // approved leave later in the month is included
  if (tags.includes('late')) totals.late += 1;
  if (tags.includes('left_early')) totals.leftEarly += 1;
  if (tags.includes('auto_checked_out')) totals.autoCheckedOut += 1;
  if (tags.includes('unverified')) totals.unverified += 1;
  totals.minutes += minutes || 0;
  totals.extraMinutes += extra || 0; // beyond the daily cap: shown separately, never added to the hours or called overtime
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

module.exports = { fail, modeFor, clockText, closeOpenDays, POLICY_DEFAULTS, getPolicy, presentPolicy, setPolicy, testLocation, checkIn, checkOut, addNote, getToday, getMonth, getTeamDay, loadDays, listPeople, monthBounds, newTotals, addToTotals, presentPerson, teamPunch };

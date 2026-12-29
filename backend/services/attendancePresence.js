// Live status: who is available right now. It is worked out when read from today's attendance record, the status the
// person chose and the meetings in progress; only the chosen status is stored. The result never holds times, locations,
// modes, leave or meeting titles. Importing this file has no side effects.
const AttendanceDay = require('../models/AttendanceDay');
const Meeting = require('../models/Meeting');
const User = require('../models/User');
const attendance = require('./attendance');
const { todayKey } = require('../utils/istDate');

const DAY_MS = 24 * 60 * 60 * 1000; // no meeting is longer

const holds = (user, permission) => user.role === 'superadmin' || (user.permissions || []).includes(permission);
const isCheckedIn = (record) => !!(record && record.checkIn && !record.checkOut);

// `meetingStart` is the latest start among the person's meetings in progress, if any. Choosing `available` at or after it
// says "I am free although the calendar says otherwise"; a meeting that starts later counts again.
function effectiveStatus(record, meetingStart) {
  if (!isCheckedIn(record)) return { status: 'checked_out', source: 'auto' };
  const chosen = record.presence;
  if (chosen && chosen.status !== 'available') return { status: chosen.status, source: 'manual' };
  if (meetingStart && !(chosen && chosen.since >= meetingStart)) return { status: 'in_meeting', source: 'calendar' };
  return { status: 'available', source: chosen ? 'manual' : 'auto' };
}

// user id -> the latest start among their meetings in progress
async function meetingsNow(ids, now) {
  const rows = await Meeting.find({
    status: 'scheduled',
    startTime: { $gt: new Date(now.getTime() - DAY_MS), $lte: now },
    endTime: { $gt: now },
    'internalParticipants.user': { $in: ids }
  }).select('startTime internalParticipants.user').sort({ startTime: 1 }).lean();
  const out = new Map();
  for (const m of rows) for (const p of m.internalParticipants) if (p.user) out.set(String(p.user), m.startTime);
  return out;
}

async function getLive({ user, now = new Date() }) {
  const policy = await attendance.getPolicy();
  if (!policy.startDate) return { enabled: false, me: { status: 'checked_out', source: 'auto', canSet: false }, people: [] };
  const date = todayKey(now);
  const records = await AttendanceDay.find({ date, checkIn: { $exists: true } }).select('user checkIn.at checkOut.at presence').lean();
  const recordOf = new Map(records.map((r) => [String(r.user), r]));

  // The team list needs attendance.view; someone who may only mark gets their own status back
  const users = holds(user, 'attendance.view')
    ? await User.find({
      isActive: true,
      isServiceAccount: { $ne: true },
      $or: [{ _id: { $in: records.map((r) => r.user) } }, { role: { $ne: 'superadmin' }, permissions: 'attendance.mark' }]
    }).select('firstName lastName jobRole avatar').sort({ firstName: 1, lastName: 1, _id: 1 }).lean()
    : [];

  const inMeeting = await meetingsNow([...users.map((u) => u._id), user._id], now);
  const statusOf = (id) => effectiveStatus(recordOf.get(String(id)), inMeeting.get(String(id)));

  return {
    enabled: true,
    me: { ...statusOf(user._id), canSet: date >= policy.startDate && holds(user, 'attendance.mark') && isCheckedIn(recordOf.get(String(user._id))) },
    people: users.map((u) => ({
      user: { _id: u._id, firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole, avatar: u.avatar },
      ...statusOf(u._id)
    }))
  };
}

// One conditional write, so a status can never land on a day that has been checked out meanwhile
async function setStatus({ user, status, now = new Date() }) {
  const policy = await attendance.getPolicy();
  const date = todayKey(now);
  if (!policy.startDate) throw attendance.fail('Attendance is not switched on.', 403, 'ATTENDANCE_OFF');
  if (date < policy.startDate) throw attendance.fail('Attendance has not started yet.', 403, 'ATTENDANCE_OFF');
  const updated = await AttendanceDay.findOneAndUpdate(
    { user: user._id, date, checkIn: { $exists: true }, checkOut: { $exists: false } },
    { $set: { presence: { status, since: now } } },
    { new: true, runValidators: true }
  );
  if (!updated) throw attendance.fail('You can set a status only while you are checked in.', 409, 'NOT_CHECKED_IN');
}

module.exports = { getLive, setStatus, effectiveStatus };

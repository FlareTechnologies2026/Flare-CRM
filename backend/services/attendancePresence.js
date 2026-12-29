// Live status: who is available right now. It is worked out when read from today's attendance day, the status the person
// chose and the meetings in progress; only the chosen status is stored. Everyone with attendance.view sees the status (and
// the note and end time the person added); check-in times, tags and distances are added for attendance.manage only. Leave
// type and reason and meeting titles are never included. Importing this file has no side effects.
const AttendanceDay = require('../models/AttendanceDay');
const Meeting = require('../models/Meeting');
const User = require('../models/User');
const attendance = require('./attendance');
const { dayEnd } = require('../utils/attendanceRules');
const { todayKey } = require('../utils/istDate');

const DAY_MS = 24 * 60 * 60 * 1000; // no meeting is longer

const holds = (user, permission) => user.role === 'superadmin' || (user.permissions || []).includes(permission);
const isCheckedIn = (record) => !!(record && record.checkIn && !record.checkOut);

// First match wins: on leave, day off, not checked in, checked out, the person's own choice, a meeting, available.
// `meeting` is { start, end } of the latest meeting in progress. Choosing `available` at or after its start says "I am free
// although the calendar says otherwise"; a meeting that starts later counts again.
function effectiveStatus(day, meeting, now) {
  if (day.status === 'on_leave' || day.status === 'day_off') return { status: day.status, source: 'auto' };
  const record = day.record;
  if (!record || !record.checkIn) return { status: 'not_checked_in', source: 'auto' };
  if (record.checkOut) return { status: 'checked_out', source: 'auto' };
  const chosen = record.presence && !(record.presence.until && record.presence.until <= now) ? record.presence : null;
  const extra = chosen ? { ...(chosen.until ? { until: chosen.until } : {}), ...(chosen.note ? { note: chosen.note } : {}) } : {};
  if (chosen && chosen.status !== 'available') return { status: chosen.status, source: 'manual', ...extra };
  if (meeting && !(chosen && chosen.since >= meeting.start)) return { status: 'in_meeting', source: 'calendar', until: meeting.end };
  return { status: 'available', source: chosen ? 'manual' : 'auto', ...extra };
}

// user id -> the latest-starting meeting in progress that they attend or organised
async function meetingsNow(ids, now) {
  const rows = await Meeting.find({
    status: 'scheduled',
    startTime: { $gt: new Date(now.getTime() - DAY_MS), $lte: now },
    endTime: { $gt: now },
    $or: [{ 'internalParticipants.user': { $in: ids } }, { createdBy: { $in: ids } }]
  }).select('startTime endTime createdBy internalParticipants.user').sort({ startTime: 1 }).lean();
  const out = new Map();
  for (const m of rows) {
    for (const id of [m.createdBy, ...m.internalParticipants.map((p) => p.user)]) if (id) out.set(String(id), { start: m.startTime, end: m.endTime });
  }
  return out;
}

// What a manager also sees about today's check-in: never coordinates
const managerDetail = (day) => (day.record?.checkIn ? {
  checkInAt: day.record.checkIn.at,
  tags: day.tags.filter((t) => t === 'late' || t === 'unverified'),
  ...(day.record.checkIn.distanceMeters === undefined ? {} : { distanceMeters: day.record.checkIn.distanceMeters })
} : {});

async function getLive({ user, now = new Date() }) {
  const policy = await attendance.getPolicy();
  if (!policy.startDate) return { enabled: false, me: { status: 'not_checked_in', source: 'auto', canSet: false }, people: [] };
  const date = todayKey(now);
  const punched = await AttendanceDay.distinct('user', { date, checkIn: { $exists: true } });

  // The team list needs attendance.view; someone who may only mark gets their own status back
  const users = holds(user, 'attendance.view')
    ? await User.find({
      isActive: true,
      isServiceAccount: { $ne: true },
      $or: [{ _id: { $in: punched } }, { role: { $ne: 'superadmin' }, permissions: 'attendance.mark' }]
    }).select('firstName lastName jobRole avatar createdAt').sort({ firstName: 1, lastName: 1, _id: 1 }).lean()
    : [];

  const everyone = users.some((u) => String(u._id) === String(user._id)) ? users : [...users, user];
  const [dayOf, inMeeting] = await Promise.all([
    attendance.loadDays({ users: everyone, from: date, to: date, policy, now }),
    meetingsNow(everyone.map((u) => u._id), now)
  ]);
  const manage = holds(user, 'attendance.manage');
  const statusOf = (u) => {
    const day = dayOf(u, date);
    return { day, status: { ...effectiveStatus(day, inMeeting.get(String(u._id)), now), wfh: day.wfh } };
  };

  const mine = statusOf(user);
  return {
    enabled: true,
    me: {
      ...mine.status,
      canSet: date >= policy.startDate && holds(user, 'attendance.mark') && isCheckedIn(mine.day.record),
      ...(inMeeting.get(String(user._id)) ? { meetingEndsAt: inMeeting.get(String(user._id)).end } : {})
    },
    people: users.map((u) => {
      const { day, status } = statusOf(u);
      return {
        user: { _id: u._id, firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole, avatar: u.avatar },
        ...status,
        ...(manage ? managerDetail(day) : {})
      };
    })
  };
}

async function openDay(now) {
  const policy = await attendance.getPolicy();
  const date = todayKey(now);
  if (!policy.startDate) throw attendance.fail('Attendance is not switched on.', 403, 'ATTENDANCE_OFF');
  if (date < policy.startDate) throw attendance.fail('Attendance has not started yet.', 403, 'ATTENDANCE_OFF');
  if (now >= dayEnd(date, policy)) throw attendance.fail(`The working day ended at ${attendance.clockText(policy.workEnd)}.`, 409, 'DAY_ENDED');
  return date;
}

// One conditional write, so a status can never land on a day that has been checked out meanwhile
async function writeToday(user, date, update) {
  const updated = await AttendanceDay.findOneAndUpdate(
    { user: user._id, date, checkIn: { $exists: true }, checkOut: { $exists: false } },
    update,
    { new: true, runValidators: true }
  );
  if (!updated) throw attendance.fail('You can set a status only while you are checked in.', 409, 'NOT_CHECKED_IN');
}

async function setStatus({ user, status, until, note, now = new Date() }) {
  const date = await openDay(now);
  if (until && new Date(until) <= now) throw attendance.fail('Choose an end time later than now.', 400, 'INVALID_TIMES');
  await writeToday(user, date, { $set: { presence: { status, since: now, ...(until ? { until } : {}), ...(note ? { note } : {}) } } });
}

async function clearStatus({ user, now = new Date() }) {
  await writeToday(user, await openDay(now), { $unset: { presence: 1 } });
}

module.exports = { getLive, setStatus, clearStatus, effectiveStatus };

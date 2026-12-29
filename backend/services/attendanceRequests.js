// WFH requests, attendance corrections and the superadmin's WFH days. Staff never change a recorded time themselves: an
// approver does, by approving a correction here. Importing this file has no side effects.
const mongoose = require('mongoose');
const AttendanceDay = require('../models/AttendanceDay');
const AttendanceRequest = require('../models/AttendanceRequest');
const Leave = require('../models/Leave');
const User = require('../models/User');
const WfhDeclaration = require('../models/WfhDeclaration');
const { fail, getPolicy, modeFor, clockText } = require('./attendance');
const { isWfhDay, isWfhSaturday } = require('./attendanceWfh');
const { isWorkingDay } = require('../utils/leaveDays');
const { todayKey, addDays, istDayRange, keyToStoredDate } = require('../utils/istDate');

const PEOPLE = 'firstName lastName';
const PAGE_SIZE = 20;
const sameId = (a, b) => String((a && a._id) || a) === String((b && b._id) || b);
const canManage = (viewer) => viewer.role === 'superadmin' || (viewer.permissions || []).includes('attendance.manage');
const entry = (action, actor, now, comment) => ({ at: now, by: actor._id, action, ...(comment ? { comment } : {}) });

// '09:30' on an IST date -> the instant
const timeOn = (date, hhmm) => new Date(istDayRange(date).start.getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))) * 60000);

async function openPolicy() {
  const policy = await getPolicy();
  if (!policy.startDate) throw fail('Attendance is not switched on.', 403, 'ATTENDANCE_OFF');
  return policy;
}

// ---- asking -----------------------------------------------------------------------------------------------------

async function checkWfh({ user, date, now }) {
  if (date < todayKey(now)) throw fail('Work from home cannot be requested for a past date.', 400, 'PAST_DATE');
  if (!isWorkingDay(date)) throw fail('That day is a Sunday or a company holiday.', 400, 'DAY_OFF');
  if (user.workMode === 'remote') throw fail('You are set up as a remote worker, so you do not need to request this.', 400, 'ALREADY_WFH');
  if (await isWfhDay(user._id, date)) throw fail('You are already working from home on that day.', 409, 'ALREADY_WFH');
  const onLeave = await Leave.exists({
    user: user._id, isActive: { $ne: false }, status: 'Approved',
    startDate: { $lt: keyToStoredDate(addDays(date, 1)) }, endDate: { $gte: keyToStoredDate(date) }
  });
  if (onLeave) throw fail('You are on approved leave on that day.', 409, 'ON_LEAVE');
}

// The day as it would be after the correction. Checked when it is asked for and again when it is approved, because the person
// may have checked in or out in between.
function correctedTimes(request, record) {
  const start = request.checkInAt || (record && record.checkIn && record.checkIn.at);
  const end = request.checkOutAt || (record && record.checkOut && record.checkOut.at);
  if (!start) throw fail('There is no check-in on that day. Add the check-in time too.', 400, 'CHECK_IN_REQUIRED');
  if (end && new Date(end) <= new Date(start)) throw fail('The check-out must be after the check-in.', 400, 'INVALID_TIMES');
}

async function checkCorrection({ user, date, times, policy, now }) {
  const today = todayKey(now);
  if (date > today || date < addDays(today, -policy.correctionWindowDays)) {
    throw fail(`A correction can be requested for today or the last ${policy.correctionWindowDays} days.`, 400, 'OUTSIDE_CORRECTION_WINDOW');
  }
  if ([times.checkInAt, times.checkOutAt].some((t) => t && t > now)) throw fail('A corrected time cannot be in the future.', 400, 'INVALID_TIMES');
  // The working day is over at its end, so no corrected time may go past it
  const end = timeOn(date, policy.workEnd);
  if ((times.checkInAt && times.checkInAt >= end) || (times.checkOutAt && times.checkOutAt > end)) {
    throw fail(`A corrected time cannot be after the working day ends at ${clockText(policy.workEnd)}.`, 400, 'INVALID_TIMES');
  }
  correctedTimes(times, await AttendanceDay.findOne({ user: user._id, date }).lean());
}

async function createRequest({ user, type, date, checkInAt, checkOutAt, reason, now = new Date() }) {
  const policy = await openPolicy();
  if (date < policy.startDate) throw fail('Attendance had not started on that day.', 400, 'BEFORE_START');
  const times = type === 'correction' ? {
    ...(checkInAt ? { checkInAt: timeOn(date, checkInAt) } : {}),
    ...(checkOutAt ? { checkOutAt: timeOn(date, checkOutAt) } : {})
  } : {};
  if (type === 'wfh') await checkWfh({ user, date, now });
  else await checkCorrection({ user, date, times, policy, now });
  try {
    return await AttendanceRequest.create({ user: user._id, type, date, ...times, reason, history: [entry('submitted', user, now)] });
  } catch (err) {
    if (err && err.code === 11000) throw fail('You already have a request waiting for that day. Cancel it first to send a new one.', 409, 'ALREADY_REQUESTED');
    throw err;
  }
}

// ---- deciding ---------------------------------------------------------------------------------------------------

async function load(id) {
  const request = mongoose.isValidObjectId(id) ? await AttendanceRequest.findById(id).lean() : null;
  if (!request) throw fail('Request not found', 404);
  return request;
}

const conflict = (status) => fail(`This request is already ${String(status).toLowerCase()}.`, 409, 'STATUS_CHANGED');

// Only one of two simultaneous decisions can match `status: 'Pending'`.
async function move(request, set, historyEntry) {
  const updated = await AttendanceRequest.findOneAndUpdate({ _id: request._id, status: 'Pending' }, { $set: set, $push: { history: historyEntry } }, { new: true, runValidators: true });
  if (!updated) throw conflict((await load(request._id)).status);
  return updated;
}

// What the day's history keeps of a replaced punch. Not the coordinates: history never holds them.
const forHistory = (p) => (p ? { at: p.at, verified: p.verified, flags: p.flags, distanceMeters: p.distanceMeters, ipMatched: p.ipMatched, note: p.note, corrected: p.corrected, auto: p.auto } : undefined);
const correctedPunch = (at) => ({ at, verified: true, flags: [], corrected: true }); // an approver vouches for it

// Writes the approved times into the day, or creates the day. The filter names the punches that were read, so a check-in or
// check-out made in the meantime is never overwritten unseen.
async function applyCorrection({ request, record, actor, now }) {
  const owner = await User.findById(request.user).select('workMode').lean();
  const unchanged = (key) => (record && record[key] ? { [`${key}.at`]: record[key].at } : { [key]: { $exists: false } });
  const mode = (record && record.mode) || modeFor(owner || {}, await isWfhDay(request.user, request.date));
  const before = { checkIn: forHistory(record && record.checkIn), checkOut: forHistory(record && record.checkOut) };
  const changed = fail('The day changed while you were deciding. Please look again.', 409, 'DAY_CHANGED');
  try {
    const day = await AttendanceDay.findOneAndUpdate(
      { user: request.user, date: request.date, ...unchanged('checkIn'), ...unchanged('checkOut') },
      {
        $set: {
          mode, corrected: true,
          ...(request.checkInAt ? { checkIn: correctedPunch(request.checkInAt) } : {}),
          ...(request.checkOutAt ? { checkOut: correctedPunch(request.checkOutAt) } : {})
        },
        $push: { history: { at: now, by: actor._id, action: 'corrected', request: request._id, before } }
      },
      { new: true, upsert: !record, runValidators: true }
    );
    if (!day) throw changed;
  } catch (err) {
    throw err && err.code === 11000 ? changed : err;
  }
}

async function decide({ id, actor, status, comment, now = new Date() }) {
  await openPolicy();
  const request = await load(id);
  if (sameId(request.user, actor)) throw fail('You cannot decide your own request. Another approver needs to decide it.', 403, 'SELF_REVIEW');
  if (request.status !== 'Pending') throw conflict(request.status);
  if (status === 'Rejected' && !(comment && comment.length >= 5)) throw fail('Give a reason for rejecting (at least 5 characters).', 400, 'REASON_REQUIRED');

  const correcting = status === 'Approved' && request.type === 'correction';
  const record = correcting ? await AttendanceDay.findOne({ user: request.user, date: request.date }).lean() : null;
  if (correcting) correctedTimes(request, record);

  const updated = await move(request, { status, reviewedBy: actor._id, reviewedAt: now, reviewComment: comment || '' }, entry(status === 'Approved' ? 'approved' : 'rejected', actor, now, comment));
  if (correcting) {
    try {
      await applyCorrection({ request, record, actor, now });
    } catch (err) {
      // The decision was claimed but the day could not be written: open the request again, so it never says approved wrongly
      await AttendanceRequest.updateOne(
        { _id: request._id, status: 'Approved' },
        { $set: { status: 'Pending', history: request.history || [] }, $unset: { reviewedBy: 1, reviewedAt: 1, reviewComment: 1 } }
      );
      throw err;
    }
  }
  return updated;
}

async function cancel({ id, actor, now = new Date() }) {
  const request = await load(id);
  if (!sameId(request.user, actor)) throw fail('Request not found', 404);
  return move(request, { status: 'Cancelled' }, entry('cancelled', actor, now));
}

// ---- reading ----------------------------------------------------------------------------------------------------

// Your own requests, or everyone's with attendance.manage (unless `mine`). Waiting ones are listed oldest first.
async function listRequests({ viewer, query = {} }) {
  const manage = canManage(viewer);
  const page = query.page || 1;
  const filter = {
    ...(manage && !query.mine ? {} : { user: viewer._id }),
    ...(query.status ? { status: query.status } : {})
  };
  const [total, rows] = await Promise.all([
    AttendanceRequest.countDocuments(filter),
    AttendanceRequest.find(filter).sort(query.status === 'Pending' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 })
      .skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).select('-history').populate('user', PEOPLE).populate('reviewedBy', PEOPLE).lean()
  ]);
  // Next to a waiting correction, what is recorded now
  const open = rows.filter((r) => r.type === 'correction' && r.status === 'Pending' && r.user);
  const days = open.length ? await AttendanceDay.find({ $or: open.map((r) => ({ user: r.user._id, date: r.date })) }).select('user date checkIn.at checkOut.at').lean() : [];
  const dayOf = new Map(days.map((d) => [`${d.user}|${d.date}`, d]));
  return {
    data: rows.map((r) => {
      const own = sameId(r.user || '', viewer);
      const day = open.includes(r) ? dayOf.get(`${r.user._id}|${r.date}`) : null;
      return {
        ...r,
        ...(open.includes(r) ? { recorded: { checkInAt: (day && day.checkIn && day.checkIn.at) || null, checkOutAt: (day && day.checkOut && day.checkOut.at) || null } } : {}),
        canCancel: own && r.status === 'Pending',
        canReview: manage && !own && r.status === 'Pending'
      };
    }),
    pagination: { page, limit: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) }
  };
}

// ---- the superadmin's WFH days ----------------------------------------------------------------------------------

async function declareWfh({ actor, date, scope, users, reason, now = new Date() }) {
  const policy = await openPolicy();
  if (date < todayKey(now)) throw fail('A WFH day cannot be in the past.', 400, 'PAST_DATE');
  if (date < policy.startDate) throw fail('Attendance has not started on that day.', 400, 'BEFORE_START');
  if (!isWorkingDay(date)) throw fail('That day is a Sunday or a company holiday.', 400, 'DAY_OFF');
  if (isWfhSaturday(date)) throw fail('Saturdays are already work from home for everyone.', 409, 'ALREADY_DECLARED');
  const ids = scope === 'users' ? [...new Set(users.map(String))] : [];
  if (ids.length && (await User.countDocuments({ _id: { $in: ids }, isActive: true, isServiceAccount: { $ne: true } })) !== ids.length) {
    throw fail('One of these people is not an active team member.', 400, 'UNKNOWN_PERSON');
  }
  if (await WfhDeclaration.exists({ date, scope: 'all', isActive: true })) throw fail('That day is already a WFH day for everyone.', 409, 'ALREADY_DECLARED');
  try {
    return await WfhDeclaration.create({ date, scope, ...(scope === 'users' ? { users: ids } : {}), reason, createdBy: actor._id });
  } catch (err) {
    if (err && err.code === 11000) throw fail('That day is already a WFH day for everyone.', 409, 'ALREADY_DECLARED');
    throw err;
  }
}

async function removeWfh({ id, actor, reason, now = new Date() }) {
  const row = mongoose.isValidObjectId(id) ? await WfhDeclaration.findOne({ _id: id, isActive: true }).lean() : null;
  if (!row) throw fail('WFH day not found', 404);
  if (row.date < todayKey(now)) throw fail('This WFH day is over, so it can no longer be removed.', 400, 'PAST_DATE');
  const updated = await WfhDeclaration.findOneAndUpdate({ _id: id, isActive: true }, { $set: { isActive: false, deletedBy: actor._id, deletedAt: now, deleteReason: reason } }, { new: true });
  if (!updated) throw fail('This WFH day was already removed.', 409, 'STATUS_CHANGED');
  return updated;
}

// From today on. The superadmin sees every declaration and who it covers; others see only the days that cover them.
async function listWfhDays({ viewer, now = new Date() }) {
  const all = viewer.role === 'superadmin';
  const rows = await WfhDeclaration.find({
    isActive: true, date: { $gte: todayKey(now) }, ...(all ? {} : { $or: [{ scope: 'all' }, { users: viewer._id }] })
  }).sort({ date: 1, _id: 1 }).limit(200).select('date scope users reason').populate('users', PEOPLE).lean();
  return all ? rows : rows.map(({ users, ...r }) => r);
}

module.exports = { createRequest, decide, cancel, listRequests, declareWfh, removeWfh, listWfhDays };

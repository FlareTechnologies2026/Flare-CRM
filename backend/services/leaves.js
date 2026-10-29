// Leave rules: policy, allowance, overlap, and every status transition. Controllers stay thin and call this.
// Business dates are IST date keys ('YYYY-MM-DD'); stored dates are those days at 00:00:00Z (utils/istDate).
// Importing this file has no side effects. Emails are not sent here: the caller enqueues notifications after a
// transition has been committed (services/leaveNotifications.js), so an email problem can never undo a status change.
const mongoose = require('mongoose');
const Leave = require('../models/Leave');
const LeavePolicy = require('../models/LeavePolicy');
const User = require('../models/User');
const { AppError } = require('../middleware/errorHandler');
const { withLock } = require('./expenseBudgets');
const { workingDaySplit } = require('../utils/leaveDays');
const { todayKey, daysBetween, monthKeyOf, keyToStoredDate, storedDateToKey } = require('../utils/istDate');

const LONGER_LEAVE_CEO_EMAIL = 'ceo@flaretechnologies.in'; // default only; the superadmin can change it in the leave policy
const POLICY_DEFAULTS = Object.freeze({ regularAllowanceDays: 2, regularPendingExpiryHours: 72, ceoRecipient: LONGER_LEAVE_CEO_EMAIL });
const MAX_RANGE_DAYS = { monthly_paid: 31, longer: 366 };
const LEAVE_TYPE_LABELS = { monthly_paid: 'Regular leave', longer: 'Longer leave' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ACTIVE = ['Pending', 'Approved'];

const POPULATE_USER = 'firstName lastName email role';
const POPULATE_PEOPLE = 'firstName lastName';

const hasPerm = (user, perm) => !!user && (user.role === 'superadmin' || (user.permissions || []).includes(perm));
const canManage = (user) => hasPerm(user, 'leaves.manage');
const canOverride = (user) => hasPerm(user, 'leaves.override');
const sameId = (a, b) => String(a && a._id ? a._id : a) === String(b && b._id ? b._id : b);

const fail = (message, status, errorCode) => {
  const err = new AppError(message, status);
  if (errorCode) err.errorCode = errorCode;
  return err;
};

// ---- policy -----------------------------------------------------------------------------------------------------

const validPolicy = {
  regularAllowanceDays: (v) => Number.isInteger(v) && v >= 0 && v <= 31,
  regularPendingExpiryHours: (v) => Number.isInteger(v) && v >= 1 && v <= 720,
  ceoRecipient: (v) => typeof v === 'string' && EMAIL_RE.test(v)
};

// The effective policy: saved values that pass validation, the code defaults for the rest.
async function getPolicy() {
  const row = await LeavePolicy.findById('leave').lean();
  const out = { ...POLICY_DEFAULTS };
  if (row) for (const key of Object.keys(validPolicy)) if (row[key] != null && validPolicy[key](row[key])) out[key] = row[key];
  return { ...out, updatedAt: row ? row.updatedAt : null, updatedBy: row ? row.updatedBy : null, isDefault: !row };
}

// Saves part of the policy (superadmin only, enforced by the route). Returns the before/after for the audit log.
async function setPolicy(patch, user) {
  const before = await getPolicy();
  const set = {};
  for (const key of Object.keys(validPolicy)) {
    if (patch[key] === undefined) continue;
    if (!validPolicy[key](patch[key])) throw fail(`Invalid value for ${key}`, 400);
    set[key] = patch[key];
  }
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { ...set, updatedBy: user._id } }, { upsert: true });
  const after = await getPolicy();
  const pick = (p) => ({ regularAllowanceDays: p.regularAllowanceDays, regularPendingExpiryHours: p.regularPendingExpiryHours, ceoRecipient: p.ceoRecipient });
  return { before: pick(before), after: pick(after), policy: after };
}

// ---- allowance --------------------------------------------------------------------------------------------------

const monthBounds = (month) => {
  const [y, m] = month.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  return { start, end: new Date(Date.UTC(y, m, 1)) };
};

// Days a leave takes out of each month: the stored split, or (legacy rows) all of it in the start date's month.
const rowMonthDays = (leave) =>
  (leave.monthDays && leave.monthDays.length
    ? leave.monthDays.map((m) => ({ month: m.month, days: m.days }))
    : [{ month: monthKeyOf(storedDateToKey(leave.startDate)), days: leave.days || 0 }]);

// Regular leave in a month for one person: used (Approved) and reserved (Pending). Cancelled, Rejected, Expired and
// soft-deleted rows release their days.
async function monthUsage(userId, month, policy, { excludeId } = {}) {
  const { start, end } = monthBounds(month);
  const query = { user: userId, leaveType: 'monthly_paid', isActive: true, status: { $in: ACTIVE }, startDate: { $lt: end }, endDate: { $gte: start } };
  if (excludeId) query._id = { $ne: excludeId };
  const rows = await Leave.find(query).select('status days monthDays startDate').lean();
  let used = 0;
  let reserved = 0;
  for (const row of rows) {
    const part = rowMonthDays(row).find((m) => m.month === month);
    if (!part) continue;
    if (row.status === 'Approved') used += part.days; else reserved += part.days;
  }
  const allowance = policy.regularAllowanceDays;
  return { month, allowance, used, reserved, remaining: Math.max(0, allowance - used - reserved) };
}

const monthLabel = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const dayWord = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

// First month in which `monthDays` would take the person over the allowance, as { error, usage } (or null).
async function allowanceProblem(userId, monthDays, policy, opts) {
  for (const part of monthDays) {
    const usage = await monthUsage(userId, part.month, policy, opts);
    if (usage.used + usage.reserved + part.days > usage.allowance) {
      return {
        usage,
        error: {
          code: 'ALLOWANCE_EXCEEDED',
          message: `Regular leave allows ${dayWord(usage.allowance)} a month. For ${monthLabel(part.month)} you have ${usage.remaining} left `
            + `(${usage.used} approved, ${usage.reserved} waiting for a decision) and this request needs ${part.days}.`
        }
      };
    }
  }
  return null;
}

// ---- validation -------------------------------------------------------------------------------------------------

// Pure checks on the dates: { errors:[{code,message}], days, monthDays }.
function checkRange({ leaveType, startKey, endKey, now = new Date() }) {
  const errors = [];
  const today = todayKey(now);
  if (endKey < startKey) errors.push({ code: 'END_BEFORE_START', message: 'The end date cannot be before the start date.' });
  if (startKey < today) errors.push({ code: 'START_IN_PAST', message: 'The start date cannot be in the past.' });
  if (endKey < startKey) return { errors, days: 0, monthDays: [] };
  if (daysBetween(startKey, endKey) + 1 > MAX_RANGE_DAYS[leaveType]) {
    errors.push({ code: 'RANGE_TOO_LONG', message: `A ${LEAVE_TYPE_LABELS[leaveType].toLowerCase()} request can cover at most ${MAX_RANGE_DAYS[leaveType]} days.` });
    return { errors, days: 0, monthDays: [] };
  }
  const { days, monthDays } = workingDaySplit(startKey, endKey);
  if (days < 1) errors.push({ code: 'NO_WORKING_DAY', message: 'The request must include at least one working day (Sundays are off).' });
  return { errors, days, monthDays };
}

async function findOverlaps(userId, startKey, endKey, excludeId) {
  const query = { user: userId, isActive: true, status: { $in: ACTIVE }, startDate: { $lte: keyToStoredDate(endKey) }, endDate: { $gte: keyToStoredDate(startKey) } };
  if (excludeId) query._id = { $ne: excludeId };
  return Leave.find(query).select('leaveType status startDate endDate days').sort({ startDate: 1 }).lean();
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const humanDate = (date) => { const k = storedDateToKey(date); return `${Number(k.slice(8, 10))} ${SHORT_MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`; };
const overlapMessage = (o) => `This overlaps your ${LEAVE_TYPE_LABELS[o.leaveType].toLowerCase()} (${o.status.toLowerCase()}) from ${humanDate(o.startDate)} to ${humanDate(o.endDate)}.`;

// Everything the apply form needs before submitting. Read-only; the same checks createLeave enforces.
async function preview({ user, leaveType, startKey, endKey, now = new Date() }) {
  const policy = await getPolicy();
  const calc = checkRange({ leaveType, startKey, endKey, now });
  const errors = [...calc.errors];
  let allowance = [];
  let overlaps = [];
  if (!calc.errors.length) {
    overlaps = await findOverlaps(user._id, startKey, endKey);
    overlaps.forEach((o) => errors.push({ code: 'LEAVE_OVERLAP', message: overlapMessage(o) }));
    if (leaveType === 'monthly_paid') {
      for (const part of calc.monthDays) {
        const usage = await monthUsage(user._id, part.month, policy);
        allowance.push({ ...usage, requested: part.days, afterRemaining: usage.allowance - usage.used - usage.reserved - part.days });
      }
      const problem = await allowanceProblem(user._id, calc.monthDays, policy);
      if (problem) errors.push(problem.error);
    }
  }
  return { leaveType, startDate: startKey, endDate: endKey, days: calc.days, monthDays: calc.monthDays, allowance, overlaps: overlaps.map(presentOverlap), errors, ok: errors.length === 0 };
}

const presentOverlap = (o) => ({ _id: o._id, leaveType: o.leaveType, status: o.status, startDate: storedDateToKey(o.startDate), endDate: storedDateToKey(o.endDate) });

// ---- history ----------------------------------------------------------------------------------------------------

const historyEntry = (action, by, fromStatus, toStatus, comment, now) => ({
  at: now, ...(by ? { by: by._id || by } : {}), action, fromStatus, toStatus, ...(comment ? { comment } : {})
});

// The history the screens show. Legacy rows have none stored, so it is rebuilt from their old fields.
function effectiveHistory(leave) {
  if (leave.history && leave.history.length) return leave.history;
  const out = [{ at: leave.createdAt, by: leave.user && leave.user._id ? leave.user._id : leave.user, action: 'submitted', toStatus: 'Pending' }];
  if (['Approved', 'Rejected'].includes(leave.status) && leave.reviewedAt) {
    out.push({ at: leave.reviewedAt, by: leave.reviewedBy && leave.reviewedBy._id ? leave.reviewedBy._id : leave.reviewedBy, action: leave.status === 'Approved' ? 'approved' : 'rejected', fromStatus: 'Pending', toStatus: leave.status, comment: leave.adminComments || undefined });
  } else if (leave.status === 'Expired') {
    out.push({ at: leave.updatedAt, action: 'expired', fromStatus: 'Pending', toStatus: 'Expired' });
  }
  return out;
}

// ---- reading ----------------------------------------------------------------------------------------------------

// What the viewer may do with a leave, for the screens (the routes enforce the same rules).
function abilities(leave, viewer, now = new Date()) {
  const today = todayKey(now);
  const startKey = storedDateToKey(leave.startDate);
  const endKey = storedDateToKey(leave.endDate);
  const owner = sameId(leave.user, viewer);
  const live = leave.isActive !== false;
  const out = {
    canCancel: false, canReview: false, canAdminCancel: false, canDelete: false,
    cancelBlockedReason: null, reviewBlockedReason: null
  };
  if (!live) return out;
  if (owner) {
    if (leave.status === 'Pending') out.canCancel = true;
    else if (leave.status === 'Approved') {
      if (startKey > today) out.canCancel = true;
      else out.cancelBlockedReason = 'This leave has already started. Ask an administrator to cancel it.';
    }
  }
  if (canManage(viewer) && leave.status === 'Pending') {
    if (owner) out.reviewBlockedReason = 'You cannot decide your own request. Another approver needs to review it.';
    else if (endKey < today) out.reviewBlockedReason = 'This leave has already ended and can no longer be decided.';
    else out.canReview = true;
  }
  if (canOverride(viewer) && !owner) {
    if (leave.status === 'Approved' && endKey >= today) out.canAdminCancel = true;
    out.canDelete = true;
  }
  return out;
}

function present(leave, viewer, now = new Date()) {
  const obj = leave.toObject ? leave.toObject() : leave;
  return {
    ...obj,
    startKey: storedDateToKey(obj.startDate),
    endKey: storedDateToKey(obj.endDate),
    history: effectiveHistory(obj),
    abilities: abilities(obj, viewer, now)
  };
}

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const populateLeave = (q) => q.populate('user', POPULATE_USER).populate('reviewedBy', POPULATE_PEOPLE).populate('cancelledBy', POPULATE_PEOPLE).populate('history.by', POPULATE_PEOPLE);

async function listLeaves({ viewer, query, now = new Date() }) {
  const manage = canManage(viewer);
  const page = query.page || 1;
  const limit = query.limit || 20;
  const filter = { isActive: true };
  if (!manage) filter.user = viewer._id; else if (query.user) filter.user = query.user;
  if (query.queue === 'needs_review') {
    if (!manage) throw fail('You do not have permission to review leave', 403);
    filter.status = 'Pending';
    // your own request is never in your queue: someone else has to decide it
    if (!query.user) filter.user = { $ne: viewer._id };
    else if (sameId(query.user, viewer)) filter.user = { $in: [] };
  } else if (query.status) filter.status = query.status;
  if (query.leaveType) filter.leaveType = query.leaveType;
  if (query.from) filter.endDate = { $gte: keyToStoredDate(query.from) };
  if (query.to) filter.startDate = { $lte: keyToStoredDate(query.to) };

  if (query.search) {
    const re = new RegExp(escapeRegex(query.search), 'i');
    const or = [{ reason: re }];
    if (manage) {
      const parts = query.search.split(/\s+/).filter(Boolean).map((p) => new RegExp(escapeRegex(p), 'i'));
      const people = await User.find({ $and: parts.map((p) => ({ $or: [{ firstName: p }, { lastName: p }] })) }).select('_id').limit(200).lean();
      if (people.length) or.push({ user: { $in: people.map((u) => u._id) } });
    }
    filter.$or = or;
  }

  const total = await Leave.countDocuments(filter);
  const rows = await populateLeave(Leave.find(filter).sort(query.queue === 'needs_review' ? { createdAt: 1 } : { createdAt: -1 }).skip((page - 1) * limit).limit(limit));
  const policy = await getPolicy();
  const data = [];
  for (const row of rows) {
    const item = present(row, viewer, now);
    if (manage && row.leaveType === 'monthly_paid' && row.status === 'Pending' && query.queue === 'needs_review') {
      const month = monthKeyOf(item.startKey);
      const usage = await monthUsage(row.user._id || row.user, month, policy);
      item.applicantAllowance = usage;
    }
    data.push(item);
  }
  return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function getLeave({ id, viewer, now = new Date() }) {
  const leave = await populateLeave(Leave.findById(id));
  if (!leave || !leave.isActive) throw fail('Leave request not found', 404);
  if (!canManage(viewer) && !sameId(leave.user, viewer)) throw fail('Leave request not found', 404);
  return present(leave, viewer, now);
}

async function getBalance({ userId, month, now = new Date() }) {
  const policy = await getPolicy();
  const usage = await monthUsage(userId, month || monthKeyOf(todayKey(now)), policy);
  // usedApproved/remaining keep their old names; reserved is new.
  return { month: usage.month, allowance: usage.allowance, usedApproved: usage.used, reserved: usage.reserved, remaining: usage.remaining };
}

async function summary({ viewer, now = new Date() }) {
  const mine = await Leave.aggregate([{ $match: { user: viewer._id, isActive: true } }, { $group: { _id: '$status', count: { $sum: 1 } } }]);
  const out = { mine: Object.fromEntries(mine.map((r) => [r._id, r.count])), review: null };
  if (canManage(viewer)) {
    const pendingFilter = { status: 'Pending', isActive: true, user: { $ne: viewer._id } };
    const [pending, longer, oldest] = await Promise.all([
      Leave.countDocuments(pendingFilter),
      Leave.countDocuments({ ...pendingFilter, leaveType: 'longer' }),
      Leave.findOne(pendingFilter).sort({ createdAt: 1 }).select('createdAt').lean()
    ]);
    out.review = { pending, pendingLonger: longer, oldestPendingAt: oldest ? oldest.createdAt : null };
  }
  out.month = await getBalance({ userId: viewer._id, now });
  return out;
}

// ---- transitions ------------------------------------------------------------------------------------------------

// One lock per person: submit, approve and the allowance checks for that person run one at a time.
const withUserLock = (userId, fn) => withLock(`leave|${String(userId)}`, fn);

async function createLeave({ user, leaveType, startKey, endKey, reason, now = new Date() }) {
  const calc = checkRange({ leaveType, startKey, endKey, now });
  if (calc.errors.length) throw fail(calc.errors[0].message, 400, calc.errors[0].code);
  const policy = await getPolicy();

  return withUserLock(user._id, async () => {
    const overlaps = await findOverlaps(user._id, startKey, endKey);
    if (overlaps.length) throw fail(overlapMessage(overlaps[0]), 409, 'LEAVE_OVERLAP');
    if (leaveType === 'monthly_paid') {
      const problem = await allowanceProblem(user._id, calc.monthDays, policy);
      if (problem) throw fail(problem.error.message, 400, problem.error.code);
    }
    return Leave.create({
      user: user._id,
      leaveType,
      startDate: keyToStoredDate(startKey),
      endDate: keyToStoredDate(endKey),
      days: calc.days,
      monthDays: calc.monthDays,
      reason,
      status: 'Pending',
      history: [historyEntry('submitted', user, undefined, 'Pending', undefined, now)]
    });
  });
}

const loadForAction = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw fail('Leave request not found', 404);
  const leave = await Leave.findById(id);
  if (!leave || !leave.isActive) throw fail('Leave request not found', 404);
  return leave;
};

const conflict = (leave, wanted) => fail(`This leave is already ${String(leave.status).toLowerCase()}, so it can no longer be ${wanted}.`, 409, 'STATUS_CHANGED');

// Returns the updated leave, or throws 409 when the record changed since it was read (so only one of two concurrent
// actions can win).
async function conditionalUpdate(leave, expectedStatus, set, entry, wanted) {
  const updated = await Leave.findOneAndUpdate(
    { _id: leave._id, status: expectedStatus, isActive: true },
    { $set: set, $push: { history: entry } },
    { new: true }
  );
  if (!updated) {
    const fresh = await Leave.findById(leave._id).select('status').lean();
    throw conflict(fresh || leave, wanted);
  }
  return updated;
}

// Approve or reject a pending leave (leaves.manage; the route checks the permission).
async function decide({ id, actor, status, comment, now = new Date() }) {
  const leave = await loadForAction(id);
  if (sameId(leave.user, actor)) throw fail('You cannot approve or reject your own leave request. Another approver needs to decide it.', 403, 'SELF_REVIEW');
  if (leave.status !== 'Pending') throw conflict(leave, status === 'Approved' ? 'approved' : 'rejected');
  if (storedDateToKey(leave.endDate) < todayKey(now)) throw fail('This leave has already ended and can no longer be decided.', 400, 'LEAVE_ENDED');
  if (status === 'Rejected' && !(comment && comment.trim().length >= 5)) throw fail('Give a reason for rejecting (at least 5 characters).', 400, 'REASON_REQUIRED');

  const run = async () => {
    if (status === 'Approved' && leave.leaveType === 'monthly_paid') {
      const policy = await getPolicy();
      const problem = await allowanceProblem(leave.user, rowMonthDays(leave), policy, { excludeId: leave._id });
      if (problem) throw fail(`Cannot approve. ${problem.error.message}`, 400, problem.error.code);
    }
    return conditionalUpdate(
      leave, 'Pending',
      { status, adminComments: comment || '', reviewedBy: actor._id, reviewedAt: now },
      historyEntry(status === 'Approved' ? 'approved' : 'rejected', actor, 'Pending', status, comment, now),
      status === 'Approved' ? 'approved' : 'rejected'
    );
  };
  return status === 'Approved' ? withUserLock(leave.user, run) : run();
}

// The applicant cancels their own Pending leave, or their own Approved leave before it starts.
async function cancelOwn({ id, actor, reason, now = new Date() }) {
  const leave = await loadForAction(id);
  if (!sameId(leave.user, actor)) throw fail('You can only cancel your own leave', 403, 'NOT_OWNER');
  if (!ACTIVE.includes(leave.status)) throw conflict(leave, 'cancelled');
  if (leave.status === 'Approved' && storedDateToKey(leave.startDate) <= todayKey(now)) {
    throw fail('This leave has already started, so it can no longer be cancelled by you. Ask an administrator to cancel it.', 400, 'ALREADY_STARTED');
  }
  const from = leave.status;
  const updated = await conditionalUpdate(
    leave, from,
    { status: 'Cancelled', cancelledBy: actor._id, cancelledAt: now, cancelReason: reason || '' },
    historyEntry('cancelled', actor, from, 'Cancelled', reason, now), 'cancelled'
  );
  return { leave: updated, from };
}

// An administrator (leaves.override) cancels someone else's Approved leave. Original dates, reviewer and decision are kept.
async function cancelAsAdmin({ id, actor, reason, now = new Date() }) {
  const leave = await loadForAction(id);
  if (sameId(leave.user, actor)) throw fail('You cannot use the administrator action on your own leave. Cancel it from your own requests instead.', 403, 'SELF_REVIEW');
  if (leave.status !== 'Approved') throw conflict(leave, 'cancelled by an administrator');
  if (storedDateToKey(leave.endDate) < todayKey(now)) throw fail('This leave has already ended.', 400, 'LEAVE_ENDED');
  const updated = await conditionalUpdate(
    leave, 'Approved',
    { status: 'Cancelled', cancelledBy: actor._id, cancelledAt: now, cancelReason: reason },
    historyEntry('admin_cancelled', actor, 'Approved', 'Cancelled', reason, now), 'cancelled by an administrator'
  );
  return { leave: updated, from: 'Approved' };
}

// Soft delete (leaves.override). Never removes data; excluded from lists, balances and analytics by isActive.
async function softDelete({ id, actor, reason, now = new Date() }) {
  const leave = await loadForAction(id);
  if (sameId(leave.user, actor)) throw fail('You cannot delete your own leave record.', 403, 'SELF_REVIEW');
  const updated = await Leave.findOneAndUpdate(
    { _id: leave._id, isActive: true },
    { $set: { isActive: false, deletedBy: actor._id, deletedAt: now, deleteReason: reason }, $push: { history: historyEntry('deleted', actor, leave.status, leave.status, reason, now) } },
    { new: true }
  );
  if (!updated) throw fail('This leave record was already deleted.', 409, 'STATUS_CHANGED');
  return updated;
}

// Expires Pending leave per the policy: regular leave after `regularPendingExpiryHours`, any leave whose start date has
// passed. Longer leave never expires by time alone. Idempotent: a second run finds nothing. Returns the expired leaves.
async function expirePending({ now = new Date() } = {}) {
  const policy = await getPolicy();
  const cutoff = new Date(now.getTime() - policy.regularPendingExpiryHours * 3600 * 1000);
  const todayStored = keyToStoredDate(todayKey(now));
  const candidates = await Leave.find({
    status: 'Pending', isActive: true,
    $or: [{ leaveType: 'monthly_paid', createdAt: { $lte: cutoff } }, { startDate: { $lt: todayStored } }]
  }).select('_id').limit(500).lean();
  const expired = [];
  for (const { _id } of candidates) {
    const updated = await Leave.findOneAndUpdate(
      { _id, status: 'Pending', isActive: true },
      { $set: { status: 'Expired' }, $push: { history: historyEntry('expired', null, 'Pending', 'Expired', undefined, now) } },
      { new: true }
    );
    if (updated) expired.push(updated);
  }
  return expired;
}

module.exports = {
  LONGER_LEAVE_CEO_EMAIL, POLICY_DEFAULTS, MAX_RANGE_DAYS, LEAVE_TYPE_LABELS,
  canManage, canOverride, sameId,
  getPolicy, setPolicy,
  monthUsage, getBalance, summary, preview, checkRange,
  listLeaves, getLeave, present, abilities, effectiveHistory, populateLeave,
  createLeave, decide, cancelOwn, cancelAsAdmin, softDelete, expirePending
};

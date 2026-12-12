// Leave rules: policy, allowance, overlap, and every status transition. Controllers stay thin and call this.
// Business dates are IST date keys ('YYYY-MM-DD'); stored dates are those days at 00:00:00Z (utils/istDate).
// Importing this file has no side effects. Emails are not sent here: the caller enqueues notifications after a
// transition has been committed (services/leaveNotifications.js), so an email problem can never undo a status change.
const mongoose = require('mongoose');
const Leave = require('../models/Leave');
const LeavePolicy = require('../models/LeavePolicy');
const User = require('../models/User');
const { AppError } = require('../middleware/errorHandler');
const LeaveLedger = require('../models/LeaveLedger');
const { withLock } = require('./expenseBudgets');
const leaveBank = require('./leaveBank');
const leaveDocuments = require('./leaveDocuments');
const holidays = require('./holidays');
const { workingDaySplit } = require('../utils/leaveDays');
const { todayKey, daysBetween, monthKeyOf, keyToStoredDate, storedDateToKey } = require('../utils/istDate');

const LONGER_LEAVE_CEO_EMAIL = 'ceo@flaretechnologies.in'; // default only; the superadmin can change it in the leave policy
const POLICY_DEFAULTS = Object.freeze({ bankStartMonth: null, categoryRulesStartMonth: null, sickMonthlyDays: 2, regularAllowanceDays: 2, regularPendingExpiryHours: 72, ceoRecipient: LONGER_LEAVE_CEO_EMAIL });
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
  ceoRecipient: (v) => typeof v === 'string' && EMAIL_RE.test(v),
  bankStartMonth: (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v),
  categoryRulesStartMonth: (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v),
  sickMonthlyDays: (v) => Number.isInteger(v) && v >= 0 && v <= 31
};

// The effective policy: saved values that pass validation, the code defaults for the rest.
async function getPolicy() {
  const row = await LeavePolicy.findById('leave').lean();
  const out = { ...POLICY_DEFAULTS };
  if (row) for (const key of Object.keys(validPolicy)) if (row[key] != null && validPolicy[key](row[key])) out[key] = row[key];
  return { ...out, updatedAt: row ? row.updatedAt : null, updatedBy: row ? row.updatedBy : null, isDefault: !row };
}

// Saves part of the policy (superadmin only, enforced by the route). Returns the before/after for the audit log.
async function setPolicy(patch, user, now = new Date()) {
  const before = await getPolicy();
  const set = {};
  for (const key of Object.keys(validPolicy)) {
    if (patch[key] === undefined) continue;
    if (!validPolicy[key](patch[key])) throw fail(`Invalid value for ${key}`, 400);
    set[key] = patch[key];
  }
  if (set.bankStartMonth !== undefined) {
    if (set.bankStartMonth > monthKeyOf(todayKey(now))) throw fail('The leave bank cannot start in a future month.', 400, 'BANK_START_IN_FUTURE');
    // Once any monthly credit exists the start month is fixed, so credits can never be back-filled or shifted.
    if (set.bankStartMonth !== before.bankStartMonth && await LeaveLedger.exists({ kind: 'accrual' })) {
      throw fail('The leave bank start month cannot be changed once leave has been credited.', 409, 'BANK_START_LOCKED');
    }
  }
  if (set.categoryRulesStartMonth !== undefined) {
    const bank = set.bankStartMonth !== undefined ? set.bankStartMonth : before.bankStartMonth;
    if (!bank) throw fail('The leave bank must be active before the paid sick and unpaid leave rules can start.', 409, 'BANK_NOT_ACTIVE');
    if (set.categoryRulesStartMonth > monthKeyOf(todayKey(now))) throw fail('The paid sick and unpaid leave rules cannot start in a future month.', 400, 'CATEGORY_START_IN_FUTURE');
    if (set.categoryRulesStartMonth < bank) throw fail('The rules cannot start before the leave bank start month.', 400, 'CATEGORY_START_BEFORE_BANK');
    // Once a paid sick credit exists the start month is fixed, so credits can never be back-filled or shifted.
    if (set.categoryRulesStartMonth !== before.categoryRulesStartMonth && await LeaveLedger.exists({ category: 'sick' })) {
      throw fail('The start month of the paid sick and unpaid leave rules cannot be changed once paid sick leave has been credited.', 409, 'CATEGORY_START_LOCKED');
    }
  }
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { ...set, updatedBy: user._id } }, { upsert: true });
  const after = await getPolicy();
  const pick = (p) => ({ bankStartMonth: p.bankStartMonth, categoryRulesStartMonth: p.categoryRulesStartMonth, sickMonthlyDays: p.sickMonthlyDays, regularAllowanceDays: p.regularAllowanceDays, regularPendingExpiryHours: p.regularPendingExpiryHours, ceoRecipient: p.ceoRecipient });
  return { before: pick(before), after: pick(after), policy: after };
}

// ---- allowance --------------------------------------------------------------------------------------------------

const { monthBounds, rowMonthDays, monthLabel, dayWord } = leaveBank;

// Regular leave in a month for one person: used (Approved) and reserved (Pending). Cancelled, Rejected, Expired and
// soft-deleted rows release their days.
async function monthUsage(userId, month, policy, { excludeId } = {}) {
  const { start, end } = monthBounds(month);
  const query = { user: userId, leaveType: 'monthly_paid', category: { $ne: 'unpaid' }, isActive: true, status: { $in: ACTIVE }, startDate: { $lt: end }, endDate: { $gte: start } };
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

// The month's balance in the old shape: the cumulative bank once bankStartMonth is set, the per-month cap before that.
// From the category rules start month on it is the month's paid sick balance (no carry-over); the same keys, plus `sick`.
async function usageFor(userId, month, policy, now) {
  if (!policy.bankStartMonth) return monthUsage(userId, month, policy);
  const cut = leaveBank.categoryStart(policy);
  if (cut && month >= cut) {
    const s = await leaveBank.sickUsage({ userId, month, policy, now });
    return {
      month, allowance: s.monthlyDays, used: s.used, reserved: s.reserved, remaining: s.remaining,
      carriedForward: 0, creditedThisMonth: s.monthlyDays, bankActive: true,
      sick: { monthlyDays: s.monthlyDays, used: s.used, reserved: s.reserved, remaining: s.remaining, resetsOn: s.resetsOn }
    };
  }
  return leaveBank.bankUsage({ userId, month, policy, now });
}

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
  if (endKey < startKey) return { errors, days: 0, monthDays: [], warnings: [] };
  if (daysBetween(startKey, endKey) + 1 > MAX_RANGE_DAYS[leaveType]) {
    errors.push({ code: 'RANGE_TOO_LONG', message: `A ${LEAVE_TYPE_LABELS[leaveType].toLowerCase()} request can cover at most ${MAX_RANGE_DAYS[leaveType]} days.` });
    return { errors, days: 0, monthDays: [], warnings: [] };
  }
  const { days, monthDays } = workingDaySplit(startKey, endKey);
  if (days < 1) errors.push({ code: 'NO_WORKING_DAY', message: 'The request must include at least one working day (Sundays and company holidays are not counted).' });
  // Not an error: holidays after the calendar's last day are simply not known yet, so those days count as working days.
  const warnings = holidays.extendsBeyondCoverage(startKey, endKey)
    ? [{ code: 'BEYOND_HOLIDAY_CALENDAR', message: `This range goes past ${humanKey(holidays.coverage.to)}, the last day the company holiday calendar covers. Holidays after that date are not counted yet.` }]
    : [];
  return { errors, days, monthDays, warnings };
}

async function findOverlaps(userId, startKey, endKey, excludeId) {
  const query = { user: userId, isActive: true, status: { $in: ACTIVE }, startDate: { $lte: keyToStoredDate(endKey) }, endDate: { $gte: keyToStoredDate(startKey) } };
  if (excludeId) query._id = { $ne: excludeId };
  return Leave.find(query).select('leaveType status startDate endDate days').sort({ startDate: 1 }).lean();
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const humanKey = (k) => `${Number(k.slice(8, 10))} ${SHORT_MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
const humanDate = (date) => humanKey(storedDateToKey(date));
const overlapMessage = (o) => `This overlaps your ${LEAVE_TYPE_LABELS[o.leaveType].toLowerCase()} (${o.status.toLowerCase()}) from ${humanDate(o.startDate)} to ${humanDate(o.endDate)}.`;

// Everything the apply form needs before submitting. Read-only; the same checks createLeave enforces.
const USE_LONGER_MESSAGE = `Leave of more than ${leaveBank.REGULAR_MAX_DAYS} working days must be applied for as longer leave.`;
const NO_DOCUMENTATION = Object.freeze({ required: false, inWindow: false, windowDays: [], reason: null });

const CATEGORY_REFUSED = 'Paid leave is no longer offered. Choose paid sick leave, or unpaid leave (loss of pay).';

async function preview({ user, leaveType, startKey, endKey, reasonCategory, category, now = new Date() }) {
  const policy = await getPolicy();
  const bankOn = !!policy.bankStartMonth;
  const catOn = !!leaveBank.categoryStart(policy);
  const calc = checkRange({ leaveType, startKey, endKey, now });
  const errors = [...calc.errors];
  let allowance = [];
  let overlaps = [];
  let sick = null;
  let unpaid = null;
  let bank = { active: false };
  const routing = { chargeableDays: calc.days, regularMaxDays: leaveBank.REGULAR_MAX_DAYS, requiredType: bankOn && calc.days > leaveBank.REGULAR_MAX_DAYS ? 'longer' : null };
  const documentation = bankOn && !calc.errors.length ? leaveBank.documentationFor({ leaveType, startKey, endKey, reasonCategory }) : { ...NO_DOCUMENTATION };
  if (!calc.errors.length) {
    overlaps = await findOverlaps(user._id, startKey, endKey);
    overlaps.forEach((o) => errors.push({ code: 'LEAVE_OVERLAP', message: overlapMessage(o) }));
    if (bankOn) {
      if (leaveType === 'monthly_paid' && routing.requiredType === 'longer') {
        errors.push({ code: 'USE_LONGER_LEAVE', message: USE_LONGER_MESSAGE });
      } else if (catOn) {
        // Paid sick leave (a balance for each month, no carry-over) or unpaid leave (no balance at all).
        const current = monthKeyOf(todayKey(now));
        if (category === 'paid') {
          errors.push({ code: 'CATEGORY_NOT_ALLOWED', message: CATEGORY_REFUSED });
        } else if (category === 'unpaid') {
          unpaid = { noBalanceUsed: true, message: 'No balance is used; this leave is unpaid.' };
        } else {
          // sick, or not chosen yet: show the sick figures; only a chosen sick request is checked against them
          const check = category === 'sick'
            ? await leaveBank.checkSickRequest({ userId: user._id, monthDays: calc.monthDays, policy, now })
            : { error: null, parts: [], before: [], after: [] };
          const timeline = check.timeline || await leaveBank.getSickTimeline({ userId: user._id, policy, now, through: calc.monthDays.length ? calc.monthDays[calc.monthDays.length - 1].month : current });
          if (check.error) errors.push(check.error);
          if (timeline.eligible) {
            sick = leaveBank.sickBlock(timeline, check, current);
            const after = category === 'sick' ? sick.projection.find((p) => p.month === current) : null;
            bank = {
              active: true, month: current, carriedForward: 0, creditedThisMonth: sick.monthlyDays, used: sick.used, reserved: sick.reserved,
              available: sick.remaining, availableAfter: after ? Math.max(0, after.closingAfter) : sick.remaining,
              projection: sick.projection.map((p) => ({ month: p.month, carriedForward: 0, credit: p.credit, used: p.used, reserved: p.reserved, requested: p.requested, closingAfter: p.closingAfter }))
            };
            allowance = sick.projection.map((p) => ({
              month: p.month, allowance: p.credit, used: p.used, reserved: p.reserved,
              remaining: Math.max(0, p.credit - p.used - p.reserved), requested: p.requested, afterRemaining: p.closingAfter
            }));
          } else {
            bank = { active: true, available: 0, projection: [] };
          }
        }
      } else {
        const check = await leaveBank.checkBankRequest({ userId: user._id, monthDays: calc.monthDays, policy, now });
        if (check.error) errors.push(check.error);
        if (check.timeline && check.timeline.eligible) bank = leaveBank.previewBlock(check.timeline, check, check.timeline.current);
        else bank = { active: true, available: 0, projection: [] };
        // the per-month rows the apply form has always read
        allowance = bank.projection.map((p) => ({
          month: p.month, allowance: p.carriedForward + p.credit, used: p.used, reserved: p.reserved,
          remaining: Math.max(0, p.carriedForward + p.credit - p.used - p.reserved), requested: p.requested, afterRemaining: p.closingAfter
        }));
      }
    } else if (leaveType === 'monthly_paid' && category !== 'unpaid') {
      for (const part of calc.monthDays) {
        const usage = await monthUsage(user._id, part.month, policy);
        allowance.push({ ...usage, requested: part.days, afterRemaining: usage.allowance - usage.used - usage.reserved - part.days });
      }
      const problem = await allowanceProblem(user._id, calc.monthDays, policy);
      if (problem) errors.push(problem.error);
    }
  }
  return {
    leaveType, startDate: startKey, endDate: endKey, days: calc.days, monthDays: calc.monthDays, allowance, bank, routing, documentation,
    ...(catOn ? { sick, unpaid } : {}),
    warnings: calc.warnings, overlaps: overlaps.map(presentOverlap), errors, ok: errors.length === 0
  };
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
  // Documents are listed by name only: storage keys, hashes and drivers never leave the server.
  const documents = obj.documents && obj.documents.map((d) => ({ _id: d._id, kind: d.kind, filename: d.file.filename, contentType: d.file.contentType, size: d.file.size, uploadedAt: d.uploadedAt }));
  return {
    ...obj,
    ...(documents ? { documents } : {}),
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
    if (manage && (row.leaveType === 'monthly_paid' || policy.bankStartMonth) && row.status === 'Pending' && query.queue === 'needs_review') {
      const month = monthKeyOf(item.startKey);
      const usage = await usageFor(row.user._id || row.user, month, policy, now);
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
  const usage = await usageFor(userId, month || monthKeyOf(todayKey(now)), policy, now);
  // usedApproved/remaining keep their old names; reserved is new. With the bank on, remaining is the days still available
  // and carriedForward / creditedThisMonth explain where they came from.
  return {
    month: usage.month, allowance: usage.allowance, usedApproved: usage.used, reserved: usage.reserved, remaining: usage.remaining,
    ...(usage.bankActive ? { bankActive: true, carriedForward: usage.carriedForward, creditedThisMonth: usage.creditedThisMonth } : {}),
    ...(usage.sick ? { sick: usage.sick } : {})
  };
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

async function createLeave({ user, leaveType, startKey, endKey, reason, category, reasonCategory, files = [], now = new Date() }) {
  const calc = checkRange({ leaveType, startKey, endKey, now });
  if (calc.errors.length) throw fail(calc.errors[0].message, 400, calc.errors[0].code);
  const policy = await getPolicy();
  const bankOn = !!policy.bankStartMonth;
  const catOn = !!leaveBank.categoryStart(policy);

  // Before the bank, unpaid leave is a request that uses no allowance. On the shared bank (without the category rules) it
  // does not exist.
  if (category === 'unpaid' && bankOn && !catOn) throw fail('Unpaid leave cannot be requested yet. Choose Sick leave or Paid leave.', 400, 'CATEGORY_NOT_ALLOWED');

  // Rules that only exist once the bank is on; before that, applications behave exactly as they always did.
  let documentation = { ...NO_DOCUMENTATION };
  if (bankOn) {
    if (leaveType === 'monthly_paid' && calc.days > leaveBank.REGULAR_MAX_DAYS) throw fail(USE_LONGER_MESSAGE, 400, 'USE_LONGER_LEAVE');
    if (!category) throw fail(catOn ? 'Choose paid sick leave, or unpaid leave (loss of pay).' : 'Choose Sick leave or Paid leave.', 400, 'CATEGORY_REQUIRED');
    if (catOn && category === 'paid') throw fail(CATEGORY_REFUSED, 400, 'CATEGORY_NOT_ALLOWED');
    if (leaveType === 'longer' && !reasonCategory) throw fail('Choose the reason type for this longer leave.', 400, 'REASON_CATEGORY_REQUIRED');
    documentation = leaveBank.documentationFor({ leaveType, startKey, endKey, reasonCategory });
  }
  if (files.length && leaveType !== 'longer') throw fail('Documents can only be attached to a longer leave.', 400, 'DOCUMENT_NOT_ALLOWED');
  if (documentation.required && !files.length) throw fail(`${documentation.reason} Attach at least one file (PDF, JPG or PNG).`, 400, 'DOCUMENT_REQUIRED');
  const checked = files.length ? leaveDocuments.check(files) : [];
  const stored = checked.length ? await leaveDocuments.store(checked, { user, kind: leaveDocuments.kindFor(reasonCategory) }) : [];

  try {
    return await withUserLock(user._id, async () => {
      const overlaps = await findOverlaps(user._id, startKey, endKey);
      if (overlaps.length) throw fail(overlapMessage(overlaps[0]), 409, 'LEAVE_OVERLAP');
      if (bankOn && catOn) {
        // paid sick leave is checked against each month's own balance; unpaid leave uses no balance
        if (category === 'sick') {
          const check = await leaveBank.checkSickRequest({ userId: user._id, monthDays: calc.monthDays, policy, now });
          if (check.error) throw fail(check.error.message, 400, check.error.code);
        }
      } else if (bankOn) {
        const check = await leaveBank.checkBankRequest({ userId: user._id, monthDays: calc.monthDays, policy, now });
        if (check.error) throw fail(check.error.message, 400, check.error.code);
      } else if (leaveType === 'monthly_paid' && category !== 'unpaid') {
        const problem = await allowanceProblem(user._id, calc.monthDays, policy);
        if (problem) throw fail(problem.error.message, 400, problem.error.code);
      }
      return await Leave.create({
        user: user._id,
        leaveType,
        startDate: keyToStoredDate(startKey),
        endDate: keyToStoredDate(endKey),
        days: calc.days,
        monthDays: calc.monthDays,
        reason,
        ...(category ? { category } : {}),
        ...(leaveType === 'longer' && reasonCategory ? { reasonCategory } : {}),
        chargedToBank: bankOn && !catOn && leaveType === 'longer',
        ...(bankOn ? { monthEndWindow: documentation.inWindow, documentationRequired: documentation.required } : {}),
        ...(stored.length ? { documents: stored } : {}),
        status: 'Pending',
        history: [historyEntry('submitted', user, undefined, 'Pending', undefined, now)]
      });
    });
  } catch (err) {
    await leaveDocuments.discard(stored); // nothing was created, so the stored files must not linger
    throw err;
  }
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
    if (status === 'Approved') {
      const policy = await getPolicy();
      // defence in depth: a leave that needed proof at submission cannot be approved without it (older rows have no snapshot)
      if (leave.documentationRequired === true && !(leave.documents && leave.documents.length)) {
        throw fail('Cannot approve. The supporting document for this leave is missing.', 400, 'DOCUMENT_REQUIRED');
      }
      if (policy.bankStartMonth) {
        // re-check the whole bank under the lock: an adjustment or another booking may have changed it since submission
        if (leave.leaveType === 'monthly_paid' || leave.chargedToBank === true) {
          const check = await leaveBank.checkBankRequest({ userId: leave.user, monthDays: rowMonthDays(leave), policy, now, excludeId: leave._id });
          if (check.error) throw fail(`Cannot approve. ${check.error.message}`, 400, check.error.code);
        }
        // from the cutover on, a sick request is also checked against its own month's paid sick balance (using the leave's own
        // category, so unpaid leave and older paid / unlabelled rows are never charged to it)
        if (leaveBank.categoryStart(policy) && leave.category === 'sick') {
          const check = await leaveBank.checkSickRequest({ userId: leave.user, monthDays: rowMonthDays(leave), policy, now, excludeId: leave._id });
          if (check.error) throw fail(`Cannot approve. ${check.error.message}`, 400, check.error.code);
        }
      } else if (leave.leaveType === 'monthly_paid' && leave.category !== 'unpaid') {
        const problem = await allowanceProblem(leave.user, rowMonthDays(leave), policy, { excludeId: leave._id });
        if (problem) throw fail(`Cannot approve. ${problem.error.message}`, 400, problem.error.code);
      }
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

// ---- documents and bank administration -------------------------------------------------------------------------

// A document of a leave, for its owner, leaves.manage holders and superadmin only. Anyone else gets the same 404 as a
// missing one. Returns the entry for documentFiles.sendEntryFile.
async function getDocument({ id, docId, viewer }) {
  if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(docId)) throw fail('Document not found', 404);
  const leave = await Leave.findById(id).select('user isActive documents');
  if (!leave || !leave.isActive || (!canManage(viewer) && !sameId(leave.user, viewer))) throw fail('Document not found', 404);
  const doc = leave.documents && leave.documents.id(docId);
  if (!doc) throw fail('Document not found', 404);
  return { leaveId: leave._id, entry: { kind: 'file', file: doc.file.toObject ? doc.file.toObject() : doc.file } };
}

// The bank statement for one person (read-only).
async function bankStatement({ userId, now = new Date() }) {
  const policy = await getPolicy();
  if (!policy.bankStartMonth) return { bankActive: false, months: [], credits: [], leaves: [] };
  return leaveBank.statement({ userId, policy, now });
}

async function bankReconciliation({ startMonth, cutoverMonth, now = new Date() }) {
  const policy = await getPolicy();
  return leaveBank.reconcile({ startMonth, cutoverMonth, policy, now });
}

// Superadmin correction of someone's bank (positive or negative). Appends one ledger row; a repeated requestId is a no-op.
async function addAdjustment({ actor, userId, days, month, category, reason, requestId, now = new Date() }) {
  const policy = await getPolicy();
  if (!policy.bankStartMonth) throw fail('The leave bank is not active yet.', 409, 'BANK_NOT_ACTIVE');
  const target = await User.findById(userId).select('createdAt isActive isServiceAccount').lean();
  if (!target) throw fail('User not found', 404);
  const current = monthKeyOf(todayKey(now));
  const m = month || current;
  if (m > current || m < policy.bankStartMonth) throw fail('Choose a month from the bank start month up to this month.', 400, 'INVALID_MONTH');
  const cut = leaveBank.categoryStart(policy);

  // From the cutover on there is only the monthly paid sick balance, so an adjustment must say so and changes that month only.
  if (cut) {
    if (category !== 'sick') throw fail('Adjustments now apply to paid sick leave only. Send category "sick" and the month it is for.', 400, 'CATEGORY_REQUIRED');
    if (m < cut) throw fail(`Paid sick leave adjustments can be made for ${monthLabel(cut)} or later.`, 400, 'INVALID_MONTH');
    return withUserLock(userId, async () => {
      await leaveBank.ensureLedgerIndexes();
      const key = `adjustment:${String(userId)}:${requestId}`;
      const existing = await LeaveLedger.findOne({ key }).lean();
      if (existing) return { entry: existing, duplicate: true };
      const timeline = await leaveBank.getSickTimeline({ userId, policy, now, through: m, user: target });
      if (!timeline.eligible) throw fail('This account does not earn paid sick leave.', 400, 'SICK_NOT_ELIGIBLE');
      const after = timeline.rebuild({ extraCredits: [{ month: m, days }], upTo: m }).find((e) => e.month === m);
      if (days < 0 && after && after.closing < 0) throw fail('This would take the paid sick leave balance below zero for that month.', 400, 'SICK_EXCEEDED');
      try {
        const entry = await LeaveLedger.create({ user: userId, kind: 'adjustment', category: 'sick', month: m, days, key, reason, createdBy: actor._id });
        return { entry: entry.toObject(), duplicate: false };
      } catch (err) {
        if (!leaveBank.isDuplicate(err)) throw err;
        return { entry: await LeaveLedger.findOne({ key }).lean(), duplicate: true };
      }
    });
  }
  return withUserLock(userId, async () => {
    await leaveBank.ensureLedgerIndexes();
    const key = `adjustment:${String(userId)}:${requestId}`;
    const existing = await LeaveLedger.findOne({ key }).lean();
    if (existing) return { entry: existing, duplicate: true };
    const timeline = await leaveBank.getBankTimeline({ userId, policy, now, user: target });
    if (!timeline.eligible) throw fail('This account does not earn leave.', 400, 'BANK_NOT_ELIGIBLE');
    if (days < 0 && leaveBank.firstShortfall(timeline.rebuild({ extraCredits: [{ month: m, days }] }), m)) {
      throw fail('This would take the leave balance below zero.', 400, 'BANK_EXCEEDED');
    }
    try {
      const entry = await LeaveLedger.create({ user: userId, kind: 'adjustment', month: m, days, key, reason, createdBy: actor._id });
      return { entry: entry.toObject(), duplicate: false };
    } catch (err) {
      if (!leaveBank.isDuplicate(err)) throw err;
      return { entry: await LeaveLedger.findOne({ key }).lean(), duplicate: true };
    }
  });
}

module.exports = {
  getDocument, bankStatement, bankReconciliation, addAdjustment,
  LONGER_LEAVE_CEO_EMAIL, POLICY_DEFAULTS, MAX_RANGE_DAYS, LEAVE_TYPE_LABELS,
  canManage, canOverride, sameId,
  getPolicy, setPolicy,
  monthUsage, getBalance, summary, preview, checkRange,
  listLeaves, getLeave, present, abilities, effectiveHistory, populateLeave,
  createLeave, decide, cancelOwn, cancelAsAdmin, softDelete, expirePending
};

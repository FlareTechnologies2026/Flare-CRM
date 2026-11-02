// Superadmin settlement of expenses: preview a period, confirm that the outstanding dues were paid, mark exactly those
// expenses settled in a recorded batch, then email each affected employee. Nothing is ever deleted.
//
// Safety design (the database in tests is a standalone server, so no transactions):
//   - execute() runs under a global lock and re-queries the eligible expenses itself; the client sends only the period,
//     a fingerprint of what it previewed and an idempotency token.
//   - Expenses are claimed with one conditional update (active, unsettled, no settlementId); if the claimed count differs
//     from the expected count, only the rows tagged with this batch are released and the batch is marked failed.
//   - A batch moves processing -> completed | failed. A crashed run is visible as a stale "processing" batch and can be
//     recovered by the superadmin.
//   - Each employee email is claimed before it is sent and marked sent only after the provider reports success.
const crypto = require('crypto');
const Expense = require('../models/Expense');
const ExpenseSettlement = require('../models/ExpenseSettlement');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');
const { sendEmail } = require('../utils/emailService');
const { renderSettlementEmail, personName } = require('../utils/expenseEmails');
const { periodFromKeys, lastCompletedPeriod } = require('../utils/expensePeriods');
const { todayKey, daysBetween } = require('../utils/istDate');
const { withLock } = require('./expenseBudgets');

// Mutable on purpose so tests can swap the sender; nothing else changes it.
const deps = { send: sendEmail };

const LOCK_ID = 'expense-settlement';
const STALE_PROCESSING_MS = 5 * 60 * 1000;
const STALE_SENDING_MS = 10 * 60 * 1000;
const MAX_SPAN_DAYS = 93;
const PAUSE_BETWEEN_EMAILS_MS = 600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const idStr = (v) => (v && v._id ? String(v._id) : String(v));
const paise = (rupees) => Math.round(Number(rupees || 0) * 100);

const conflict = (message, code) => {
  const err = new AppError(message, 409);
  err.errorCode = code;
  return err;
};

// The period to settle. No dates given: the most recent completed Finance period. A period must have ended.
function resolvePeriod({ startKey, endKey } = {}, now = new Date()) {
  const today = todayKey(now);
  if (!startKey && !endKey) return lastCompletedPeriod(today);
  if (!startKey || !endKey) throw new AppError('Give both a start and an end date', 400);
  if (startKey > endKey) throw new AppError('The start date must not be after the end date', 400);
  if (endKey >= today) throw new AppError('Only periods that have fully ended can be settled', 400);
  if (daysBetween(startKey, endKey) + 1 > MAX_SPAN_DAYS) throw new AppError(`A settlement can cover at most ${MAX_SPAN_DAYS} days`, 400);
  return periodFromKeys(startKey, endKey);
}

async function loadEligible(period) {
  return Expense.find({ isActive: true, settledAt: null, date: { $gte: period.start, $lt: period.end } })
    .select('-receipt')
    .sort({ date: 1, _id: 1 })
    .lean();
}

function groupByEmployee(rows) {
  const by = new Map();
  rows.forEach((e) => {
    const k = idStr(e.paidBy);
    if (!by.has(k)) by.set(k, { user: e.paidBy, paise: 0, expenseIds: [], categories: new Map(), rows: [] });
    const g = by.get(k);
    g.paise += paise(e.amount);
    g.expenseIds.push(e._id);
    g.rows.push(e);
    const c = g.categories.get(e.category) || { total: 0, count: 0 };
    c.total += paise(e.amount);
    c.count += 1;
    g.categories.set(e.category, c);
  });
  return [...by.values()].map((g) => ({
    user: g.user,
    total: g.paise / 100,
    count: g.expenseIds.length,
    expenseIds: g.expenseIds,
    categoryTotals: [...g.categories.entries()].map(([category, c]) => ({ category, total: c.total / 100, count: c.count })).sort((a, b) => b.total - a.total),
    rows: g.rows
  }));
}

const fingerprintOf = (period, rows) => crypto.createHash('sha256').update(
  `${period.key}|${rows.map((e) => `${e._id}:${paise(e.amount)}:${e.category}:${idStr(e.paidBy)}:${new Date(e.updatedAt).getTime()}`).join(',')}`
).digest('hex');

// What a settlement of `period` would do right now, plus what is left out and why.
async function preview(range, now = new Date()) {
  const period = resolvePeriod(range, now);
  const rows = await loadEligible(period);
  const employees = groupByEmployee(rows);
  const users = await User.find({ _id: { $in: employees.map((e) => e.user) } }).select('firstName lastName email');
  const byId = new Map(users.map((u) => [String(u._id), u]));

  const outside = (cond) => Expense.aggregate([
    { $match: { isActive: true, settledAt: null, date: cond } },
    { $group: { _id: null, count: { $sum: 1 }, paise: { $sum: { $round: [{ $multiply: ['$amount', 100] }, 0] } } } }
  ]).then(([r]) => ({ count: r ? r.count : 0, total: r ? r.paise / 100 : 0 }));
  const [older, later, deletedCount, settledCount] = await Promise.all([
    outside({ $lt: period.start }),
    outside({ $gte: period.end }),
    Expense.countDocuments({ isActive: false, date: { $gte: period.start, $lt: period.end } }),
    Expense.countDocuments({ isActive: true, settledAt: { $ne: null }, date: { $gte: period.start, $lt: period.end } })
  ]);

  return {
    period: { startKey: period.startKey, endKey: period.endKey, label: period.label },
    fingerprint: fingerprintOf(period, rows),
    count: rows.length,
    grandTotal: employees.reduce((s, e) => s + paise(e.total), 0) / 100,
    employees: employees.map((e) => {
      const u = byId.get(idStr(e.user));
      return {
        user: { _id: idStr(e.user), name: personName(u), hasEmail: !!(u && u.email) },
        total: e.total,
        count: e.count,
        categoryTotals: e.categoryTotals,
        expenses: e.rows.map((r) => ({ _id: r._id, date: r.date, category: r.category, description: r.description, amount: r.amount }))
      };
    }).sort((a, b) => b.total - a.total),
    excluded: {
      outstandingBeforePeriod: older,
      outstandingAfterPeriod: later,
      alreadySettledInPeriod: { count: settledCount },
      deletedInPeriod: { count: deletedCount }
    }
  };
}

const audit = (ctx, action, entityId, description, metadata, changes) => AuditLog.log({
  user: ctx.user._id, action, entity: 'expense', entityId, description, ipAddress: ctx.ip, metadata, ...(changes ? { changes } : {})
});

async function createBatch({ period, fingerprint, token, attested, employees, rows, actor, now }) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const reference = `STL-${todayKey(now).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    try {
      return await ExpenseSettlement.create({
        reference, token, fingerprint,
        periodStartKey: period.startKey, periodEndKey: period.endKey, periodStart: period.start, periodEnd: period.end,
        status: 'processing', settledBy: actor._id, settledAt: now, paymentAttested: !!attested,
        grandTotal: employees.reduce((s, e) => s + paise(e.total), 0) / 100,
        expenseCount: rows.length,
        entries: employees.map((e) => ({ user: e.user, total: e.total, count: e.count, expenseIds: e.expenseIds, categoryTotals: e.categoryTotals }))
      });
    } catch (err) {
      if (err.code === 11000 && err.keyPattern && err.keyPattern.reference) continue; // reference collision: pick another
      throw err;
    }
  }
  throw new AppError('Could not allocate a settlement reference, please try again', 503);
}

// Puts back the expenses this batch tagged (only those) and records why it failed.
async function releaseBatch(batch, message) {
  await Expense.updateMany({ settlementId: batch._id }, { $set: { settledAt: null }, $unset: { settledBy: 1, settlementId: 1 } });
  await ExpenseSettlement.updateOne({ _id: batch._id }, { $set: { status: 'failed', error: String(message).slice(0, 300) } });
}

/**
 * Settle the eligible expenses of a period. Repeating a request with the same token returns the same batch.
 * Returns { batch, replay, notifications }.
 */
async function execute({ startKey, endKey, fingerprint, token, attested, hideAfter = false }, ctx, { now = new Date(), pauseMs = PAUSE_BETWEEN_EMAILS_MS } = {}) {
  if (!attested) throw new AppError('Confirm that the dues were paid before settling', 400);
  const actor = ctx.user;

  const outcome = await withLock(LOCK_ID, async () => {
    const existing = await ExpenseSettlement.findOne({ token });
    if (existing) {
      const same = existing.periodStartKey === startKey && existing.periodEndKey === endKey && existing.fingerprint === fingerprint && String(existing.settledBy) === String(actor._id);
      if (!same) throw conflict('This confirmation token was already used for a different settlement', 'SETTLEMENT_TOKEN_REUSED');
      return { batch: existing, replay: true };
    }

    const period = resolvePeriod({ startKey, endKey }, now);
    const rows = await loadEligible(period);
    if (fingerprintOf(period, rows) !== fingerprint) {
      throw conflict('Expenses changed since you previewed this settlement. Review the new totals and confirm again.', 'SETTLEMENT_CHANGED');
    }
    if (!rows.length) throw new AppError('There are no outstanding expenses to settle in this period', 400);

    const employees = groupByEmployee(rows);
    let batch;
    try {
      batch = await createBatch({ period, fingerprint, token, attested, employees, rows, actor, now });
    } catch (err) {
      if (err.code === 11000) throw conflict('This settlement was already submitted', 'SETTLEMENT_DUPLICATE');
      throw err;
    }

    try {
      const claim = await Expense.updateMany(
        { _id: { $in: rows.map((r) => r._id) }, isActive: true, settledAt: null, settlementId: { $exists: false } },
        { $set: { settledAt: now, settledBy: actor._id, settlementId: batch._id } }
      );
      if (claim.modifiedCount !== rows.length) {
        await releaseBatch(batch, `Expected ${rows.length} expenses but claimed ${claim.modifiedCount}`);
        throw conflict('Some expenses changed while settling, so nothing was settled. Preview again and retry.', 'SETTLEMENT_CONFLICT');
      }
      await ExpenseSettlement.updateOne({ _id: batch._id }, { $set: { status: 'completed' } });
    } catch (err) {
      if (!(err instanceof AppError)) await releaseBatch(batch, err.message).catch(() => {});
      throw err;
    }

    // Optional: also tuck these away in the superadmin's list. A flag only; the settlement above is already complete.
    if (hideAfter) {
      await Expense.updateMany(
        { settlementId: batch._id, hiddenAt: null },
        { $set: { hiddenAt: now, hiddenBy: actor._id, hideReason: 'Hidden when settled' } }
      );
    }

    batch = await ExpenseSettlement.findById(batch._id);
    await audit(ctx, 'status_change', batch._id, `Settled ${batch.expenseCount} expense(s) for ${period.label} (${batch.reference})`, {
      kind: 'settlement', reference: batch.reference, periodStartKey: period.startKey, periodEndKey: period.endKey,
      grandTotal: batch.grandTotal, expenseCount: batch.expenseCount, employees: batch.entries.length, hiddenAfter: !!hideAfter
    });
    return { batch, replay: false };
  });

  const notifications = outcome.replay ? null : await sendNotifications(outcome.batch._id, ctx, { now, pauseMs });
  return { batch: await ExpenseSettlement.findById(outcome.batch._id), replay: outcome.replay, notifications };
}

// ---- notifications --------------------------------------------------------------------------------------------------

const markNotification = (batchId, userId, set, unset) => ExpenseSettlement.updateOne(
  { _id: batchId },
  { $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`entries.$[e].notification.${k}`, v])), ...(unset ? { $unset: { 'entries.$[e].notification.lastError': 1 } } : {}) },
  { arrayFilters: [{ 'e.user': userId }] }
);

/**
 * Emails every employee of a completed batch whose notification is pending or failed (or stuck sending). Safe to call
 * repeatedly: an employee already marked sent is never emailed again.
 */
async function sendNotifications(batchId, ctx, { now = new Date(), pauseMs = PAUSE_BETWEEN_EMAILS_MS } = {}) {
  const summary = { sent: 0, failed: 0, skipped: 0 };
  const batch = await ExpenseSettlement.findById(batchId).lean();
  if (!batch || batch.status !== 'completed') return summary;
  const stale = new Date(now.getTime() - STALE_SENDING_MS);
  let first = true;

  for (const entry of batch.entries) {
    const claimed = await ExpenseSettlement.findOneAndUpdate(
      {
        _id: batchId,
        entries: { $elemMatch: { user: entry.user, $or: [{ 'notification.status': { $in: ['pending', 'failed'] } }, { 'notification.status': 'sending', 'notification.claimedAt': { $lt: stale } }] } }
      },
      { $set: { 'entries.$.notification.status': 'sending', 'entries.$.notification.claimedAt': now }, $inc: { 'entries.$.notification.attempts': 1 } },
      { new: true }
    );
    if (!claimed) { summary.skipped += 1; continue; }

    try {
      const employee = await User.findById(entry.user).select('firstName lastName email');
      if (!employee || !employee.email) {
        await markNotification(batchId, entry.user, { status: 'failed', lastError: 'No email address for this employee' });
        summary.failed += 1;
        continue;
      }
      const expenses = await Expense.find({ _id: { $in: entry.expenseIds } }).select('-receipt').sort({ date: 1 }).lean();
      const mail = renderSettlementEmail({ employee, batch, entry, expenses });
      if (!first && pauseMs) await sleep(pauseMs);
      first = false;
      const result = await deps.send({ to: employee.email, subject: mail.subject, html: mail.html, text: mail.text });
      if (result && result.success === false) {
        await markNotification(batchId, entry.user, { status: 'failed', lastError: String(result.error || 'send failed').slice(0, 300) });
        summary.failed += 1;
      } else {
        await markNotification(batchId, entry.user, { status: 'sent', sentAt: new Date() }, true);
        summary.sent += 1;
      }
    } catch (err) {
      await markNotification(batchId, entry.user, { status: 'failed', lastError: String(err.message || 'send failed').slice(0, 300) });
      summary.failed += 1;
    }
  }
  if (ctx && (summary.sent || summary.failed)) {
    await audit(ctx, 'email_sent', batchId, `Settlement ${batch.reference}: ${summary.sent} email(s) sent, ${summary.failed} failed`, { kind: 'settlement_notifications', ...summary });
  }
  return summary;
}

// ---- recovery and corrections ---------------------------------------------------------------------------------------

// A batch stuck in "processing" (the server stopped mid-way): finish it if every expense was claimed, otherwise release.
async function recover(batchId, ctx, { now = new Date() } = {}) {
  return withLock(LOCK_ID, async () => {
    const batch = await ExpenseSettlement.findById(batchId);
    if (!batch) throw new AppError('Settlement not found', 404);
    if (batch.status !== 'processing') throw conflict('This settlement is not stuck', 'SETTLEMENT_NOT_STUCK');
    if (now.getTime() - new Date(batch.updatedAt).getTime() < STALE_PROCESSING_MS) throw conflict('This settlement is still being processed. Try again in a few minutes.', 'SETTLEMENT_IN_PROGRESS');
    const claimed = await Expense.countDocuments({ settlementId: batch._id });
    if (claimed === batch.expenseCount) {
      await ExpenseSettlement.updateOne({ _id: batch._id }, { $set: { status: 'completed' } });
    } else {
      await releaseBatch(batch, `Recovered: ${claimed} of ${batch.expenseCount} expenses were claimed`);
    }
    const after = await ExpenseSettlement.findById(batch._id);
    await audit(ctx, 'update', batch._id, `Recovered settlement ${batch.reference}: now ${after.status}`, { kind: 'settlement_recover', claimed, expected: batch.expenseCount });
    return after;
  });
}

// Reopen a whole batch (superadmin, reason required). The expenses become outstanding again; history is kept.
async function reopenBatch(batchId, reason, ctx, { now = new Date() } = {}) {
  return withLock(LOCK_ID, async () => {
    const batch = await ExpenseSettlement.findById(batchId);
    if (!batch) throw new AppError('Settlement not found', 404);
    if (batch.status !== 'completed') throw conflict('Only a completed settlement can be reopened', 'SETTLEMENT_NOT_COMPLETED');
    const result = await Expense.updateMany(
      { settlementId: batch._id },
      { $set: { settledAt: null, hiddenAt: null, reopenedAt: now, reopenedBy: ctx.user._id, reopenReason: reason }, $unset: { settledBy: 1, settlementId: 1, hiddenBy: 1, hideReason: 1 } }
    );
    await ExpenseSettlement.updateOne({ _id: batch._id }, { $set: { status: 'reopened', reopenedAt: now, reopenedBy: ctx.user._id, reopenReason: reason } });
    await audit(ctx, 'update', batch._id, `Reopened settlement ${batch.reference}`, { kind: 'settlement_reopen', reason, expenses: result.modifiedCount }, { before: { status: 'completed' }, after: { status: 'reopened' } });
    return { batch: await ExpenseSettlement.findById(batch._id), reopened: result.modifiedCount };
  });
}

// Reopen one settled expense (also legacy ones settled by the old job).
async function reopenExpense(expenseId, reason, ctx, { now = new Date() } = {}) {
  return withLock(LOCK_ID, async () => {
    const expense = await Expense.findOne({ _id: expenseId, isActive: true, settledAt: { $ne: null } }).select('-receipt');
    if (!expense) throw new AppError('Settled expense not found', 404);
    const batchId = expense.settlementId;
    await Expense.updateOne(
      { _id: expense._id, settledAt: { $ne: null } },
      { $set: { settledAt: null, hiddenAt: null, reopenedAt: now, reopenedBy: ctx.user._id, reopenReason: reason }, $unset: { settledBy: 1, settlementId: 1, hiddenBy: 1, hideReason: 1 } }
    );
    if (batchId) {
      await ExpenseSettlement.updateOne({ _id: batchId }, { $push: { reopens: { expense: expense._id, by: ctx.user._id, at: now, reason } } });
    }
    await audit(ctx, 'update', expense._id, `Reopened settled expense "${expense.description}"`, { kind: 'expense_reopen', reason, settlementId: batchId || null, legacy: !batchId }, { before: { settledAt: expense.settledAt }, after: { settledAt: null } });
    return Expense.findById(expense._id).select('-receipt');
  });
}

// ---- history --------------------------------------------------------------------------------------------------------

const notificationCounts = (entries) => entries.reduce((c, e) => { c[e.notification.status] = (c[e.notification.status] || 0) + 1; return c; }, {});

async function list({ page = 1, limit = 20 } = {}) {
  const [total, rows] = await Promise.all([
    ExpenseSettlement.countDocuments({}),
    ExpenseSettlement.find({}).select('-entries.expenseIds').sort({ settledAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).populate('settledBy', 'firstName lastName').lean()
  ]);
  return {
    data: rows.map((b) => ({ ...b, notifications: notificationCounts(b.entries), entries: undefined, employees: b.entries.length })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
  };
}

async function detail(batchId) {
  const batch = await ExpenseSettlement.findById(batchId).populate('settledBy', 'firstName lastName').populate('reopenedBy', 'firstName lastName').populate('entries.user', 'firstName lastName email').lean();
  if (!batch) throw new AppError('Settlement not found', 404);
  const ids = batch.entries.flatMap((e) => e.expenseIds);
  const expenses = await Expense.find({ _id: { $in: ids } }).select('-receipt.data').sort({ date: 1 }).lean();
  const byId = new Map(expenses.map((e) => [String(e._id), { ...e, receipt: { filename: e.receipt && e.receipt.filename, contentType: e.receipt && e.receipt.contentType, size: e.receipt && e.receipt.size, hasReceipt: !!(e.receipt && e.receipt.contentType) } }]));
  return {
    ...batch,
    notifications: notificationCounts(batch.entries),
    entries: batch.entries.map((e) => ({ ...e, user: e.user ? { _id: e.user._id, firstName: e.user.firstName, lastName: e.user.lastName, hasEmail: !!e.user.email } : null, expenses: e.expenseIds.map((id) => byId.get(String(id))).filter(Boolean) }))
  };
}

module.exports = { deps, resolvePeriod, preview, execute, sendNotifications, recover, reopenBatch, reopenExpense, list, detail, STALE_PROCESSING_MS };

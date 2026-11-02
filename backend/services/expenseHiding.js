// Superadmin housekeeping: hide settled expenses from the expense list (all of them, a date range, or one at a time) and
// bring them back. Hiding is a flag and nothing else. The expense stays settled and active, so the settlement batch, the
// monthly category limits, the Finance report, CSV exports and the employee's own list are all unchanged.
//
// Same safety shape as settlement: the client sends only the range, the fingerprint it previewed and a reason; the
// server re-queries the eligible rows itself, under a lock, and refuses if they changed since the preview.
const crypto = require('crypto');
const Expense = require('../models/Expense');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');
const { periodFromKeys } = require('../utils/expensePeriods');
const { withLock } = require('./expenseBudgets');

const LOCK_ID = 'expense-hide';
const idStr = (v) => (v && v._id ? String(v._id) : String(v));
const paise = (rupees) => Math.round(Number(rupees || 0) * 100);

const conflict = (message, code) => {
  const err = new AppError(message, 409);
  err.errorCode = code;
  return err;
};

// No dates: every settled expense. Both dates: that inclusive IST range, by the expense's own date.
function resolveRange({ startKey, endKey } = {}) {
  if (!startKey && !endKey) return null;
  if (!startKey || !endKey) throw new AppError('Give both a start and an end date, or leave both empty', 400);
  if (startKey > endKey) throw new AppError('The start date must not be after the end date', 400);
  return periodFromKeys(startKey, endKey);
}

// Settled, still active, not yet hidden. Legacy-settled expenses (no batch) are included.
const eligibleFilter = (range) => ({
  isActive: true,
  settledAt: { $ne: null },
  hiddenAt: null,
  ...(range ? { date: { $gte: range.start, $lt: range.end } } : {})
});

const loadEligible = (range) => Expense.find(eligibleFilter(range))
  .select('-receipt')
  .populate('settlementId', 'reference')
  .sort({ date: 1, _id: 1 })
  .lean();

const fingerprintOf = (range, rows) => crypto.createHash('sha256').update(
  `${range ? range.key : 'all'}|${rows.map((e) => `${e._id}:${paise(e.amount)}:${new Date(e.updatedAt).getTime()}`).join(',')}`
).digest('hex');

const summarise = (range, rows) => ({
  range: range ? { startKey: range.startKey, endKey: range.endKey, label: range.label } : null,
  fingerprint: fingerprintOf(range, rows),
  count: rows.length,
  total: rows.reduce((s, e) => s + paise(e.amount), 0) / 100,
  legacyCount: rows.filter((e) => !e.settlementId).length,
  batchCount: new Set(rows.filter((e) => e.settlementId).map((e) => idStr(e.settlementId))).size
});

// What hiding this range would do right now. Read only.
async function preview(range) {
  const r = resolveRange(range);
  return summarise(r, await loadEligible(r));
}

const auditRows = (ctx, rows, action, extra) => AuditLog.insertMany(rows.map((e) => ({
  user: ctx.user._id,
  action: 'update',
  entity: 'expense',
  entityId: e._id,
  description: `${action} settled expense "${e.description}"`,
  ipAddress: ctx.ip,
  metadata: {
    kind: action === 'Hid' ? 'expense_hide' : 'expense_restore',
    amount: e.amount,
    category: e.category,
    settlementReference: e.settlementId && e.settlementId.reference ? e.settlementId.reference : null,
    legacy: !e.settlementId,
    ...extra
  }
})), { ordered: false }).catch((err) => console.error('Audit log error:', err.message));

/** Hides every eligible expense of the range. Returns { count, total }. */
async function hideRange({ startKey, endKey, fingerprint, reason }, ctx, { now = new Date() } = {}) {
  const range = resolveRange({ startKey, endKey });
  return withLock(LOCK_ID, async () => {
    const rows = await loadEligible(range);
    if (fingerprintOf(range, rows) !== fingerprint) {
      throw conflict('Expenses changed since you previewed this. Review the new totals and confirm again.', 'HIDE_CHANGED');
    }
    if (!rows.length) throw new AppError('There are no settled expenses to hide in this range', 400);

    const ids = rows.map((r) => r._id);
    const res = await Expense.updateMany(
      { _id: { $in: ids }, ...eligibleFilter(null) },
      { $set: { hiddenAt: now, hiddenBy: ctx.user._id, hideReason: reason } }
    );
    if (res.modifiedCount !== rows.length) {
      // put back only what this call just hid
      await Expense.updateMany({ _id: { $in: ids }, hiddenAt: now, hiddenBy: ctx.user._id }, { $set: { hiddenAt: null }, $unset: { hiddenBy: 1, hideReason: 1 } });
      throw conflict('Some expenses changed while hiding, so nothing was hidden. Preview again and retry.', 'HIDE_CONFLICT');
    }
    await auditRows(ctx, rows, 'Hid', { reason, bulk: true, range: range ? range.key : 'all' });
    const total = rows.reduce((s, e) => s + paise(e.amount), 0) / 100;
    await AuditLog.log({
      user: ctx.user._id, action: 'update', entity: 'expense', description: `Hid ${rows.length} settled expense(s) from the list`, ipAddress: ctx.ip,
      metadata: { kind: 'expense_hide_range', count: rows.length, total, reason, range: range ? range.key : 'all' }
    });
    return { count: rows.length, total };
  });
}

/** Hides one settled expense. */
async function hideExpense(expenseId, reason, ctx, { now = new Date() } = {}) {
  return withLock(LOCK_ID, async () => {
    const expense = await Expense.findOne({ _id: expenseId, isActive: true }).select('-receipt').populate('settlementId', 'reference');
    if (!expense) throw new AppError('Expense not found', 404);
    if (!expense.settledAt) throw conflict('Only a settled expense can be hidden', 'EXPENSE_NOT_SETTLED');
    if (expense.hiddenAt) throw conflict('This expense is already hidden', 'EXPENSE_ALREADY_HIDDEN');
    await Expense.updateOne({ _id: expense._id, hiddenAt: null }, { $set: { hiddenAt: now, hiddenBy: ctx.user._id, hideReason: reason } });
    await auditRows(ctx, [expense.toObject()], 'Hid', { reason, bulk: false });
    return Expense.findById(expense._id).select('-receipt');
  });
}

/** Shows a hidden expense again. It stays settled. */
async function restoreExpense(expenseId, ctx) {
  return withLock(LOCK_ID, async () => {
    const expense = await Expense.findOne({ _id: expenseId, isActive: true }).select('-receipt').populate('settlementId', 'reference');
    if (!expense) throw new AppError('Expense not found', 404);
    if (!expense.hiddenAt) throw conflict('This expense is not hidden', 'EXPENSE_NOT_HIDDEN');
    await Expense.updateOne({ _id: expense._id }, { $set: { hiddenAt: null }, $unset: { hiddenBy: 1, hideReason: 1 } });
    await auditRows(ctx, [expense.toObject()], 'Restored', { previousReason: expense.hideReason || null });
    return Expense.findById(expense._id).select('-receipt');
  });
}

module.exports = { resolveRange, eligibleFilter, preview, hideRange, hideExpense, restoreExpense };

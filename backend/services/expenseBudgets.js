// Shared monthly spending limit per expense category. Month boundaries are IST calendar months. Spend counts every
// employee's active (not soft-deleted) expenses in the category. Importing this file has no side effects.
const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const ExpenseCategoryBudget = require('../models/ExpenseCategoryBudget');
const { AppError } = require('../middleware/errorHandler');
const { EXPENSE_CATEGORIES, toPaise } = require('../utils/expenseCategories');
const { todayKey } = require('../utils/istDate');

const SNACKS_CATEGORY = 'Snacks';
const SNACKS_BOOTSTRAP_LIMIT = 2000; // used only until a Snacks limit is saved, so behaviour is unchanged on deploy
const WARNING_PERCENT = 80;

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const inr = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// [start, end) of the IST calendar month containing `date`, plus a 'YYYY-MM' key.
function getIstMonthBounds(date = new Date()) {
  const ist = new Date(new Date(date).getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month, 1) - IST_OFFSET_MS),
    end: new Date(Date.UTC(year, month + 1, 1) - IST_OFFSET_MS),
    key: `${year}-${String(month + 1).padStart(2, '0')}`
  };
}

// The configured limit in paise: { paise, source: 'saved' | 'default' }, or null when the category is not configured.
async function getLimit(category) {
  const row = await ExpenseCategoryBudget.findOne({ category }).lean();
  if (row) return { paise: toPaise(row.monthlyLimit), source: 'saved', row };
  if (category === SNACKS_CATEGORY) return { paise: toPaise(SNACKS_BOOTSTRAP_LIMIT), source: 'default', row: null };
  return null;
}

// Spend in paise for a category in the IST month of `date`, optionally leaving one expense out (the one being edited).
async function getSpentPaise(category, date, excludeId) {
  const { start, end } = getIstMonthBounds(date);
  const match = { category, isActive: true, date: { $gte: start, $lt: end } };
  if (excludeId) match._id = { $ne: new mongoose.Types.ObjectId(String(excludeId)) };
  const [row] = await Expense.aggregate([
    { $match: match },
    { $group: { _id: null, paise: { $sum: { $round: [{ $multiply: ['$amount', 100] }, 0] } } } }
  ]);
  return row ? row.paise : 0;
}

function stateOf(limitPaise, spentPaise) {
  if (limitPaise == null) return 'not_configured';
  if (spentPaise >= limitPaise) return 'reached';
  if (limitPaise > 0 && (spentPaise / limitPaise) * 100 >= WARNING_PERCENT) return 'warning';
  return 'ok';
}

// Usage of every category for the IST month of `date` (default: now).
async function getOverview(date = new Date()) {
  const { start, end, key } = getIstMonthBounds(date);
  const [rows, spentRows] = await Promise.all([
    ExpenseCategoryBudget.find({}).populate('updatedBy', 'firstName lastName').lean(),
    Expense.aggregate([
      { $match: { isActive: true, date: { $gte: start, $lt: end } } },
      { $group: { _id: '$category', paise: { $sum: { $round: [{ $multiply: ['$amount', 100] }, 0] } } } }
    ])
  ]);
  const saved = new Map(rows.map((r) => [r.category, r]));
  const spent = new Map(spentRows.map((r) => [r._id, r.paise]));
  const categories = EXPENSE_CATEGORIES.map((category) => {
    const row = saved.get(category);
    const limitPaise = row ? toPaise(row.monthlyLimit) : category === SNACKS_CATEGORY ? toPaise(SNACKS_BOOTSTRAP_LIMIT) : null;
    const spentPaise = spent.get(category) || 0;
    return {
      category,
      limit: limitPaise == null ? null : limitPaise / 100,
      limitSource: row ? 'saved' : limitPaise == null ? 'none' : 'default',
      spent: spentPaise / 100,
      remaining: limitPaise == null ? null : Math.max(0, limitPaise - spentPaise) / 100,
      overBy: limitPaise != null && spentPaise > limitPaise ? (spentPaise - limitPaise) / 100 : 0,
      percentUsed: limitPaise ? Math.round((spentPaise / limitPaise) * 1000) / 10 : null,
      state: stateOf(limitPaise, spentPaise),
      updatedAt: row ? row.updatedAt : null,
      updatedBy: row && row.updatedBy ? { _id: row.updatedBy._id, firstName: row.updatedBy.firstName, lastName: row.updatedBy.lastName } : null
    };
  });
  return { month: key, warningPercent: WARNING_PERCENT, categories };
}

// ---- locking ----------------------------------------------------------------------------------------------------
// Tiny cross-process mutex (one lock document per category and month) so "read the month's total, then insert" cannot
// interleave across concurrent requests or server instances. A transaction alone would not stop two snapshot reads from
// both passing. The collection is opened on first use, never at import.
const LOCK_TTL_MS = 15 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lockCollection = () => mongoose.connection.collection('expensebudgetlocks');

async function acquireLock(id) {
  const locks = lockCollection();
  const deadline = Date.now() + 10 * 1000;
  while (Date.now() < deadline) {
    const now = new Date();
    try {
      // Matches only when free or expired; otherwise the upsert collides on _id.
      await locks.updateOne(
        { _id: id, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] },
        { $set: { lockedUntil: new Date(now.getTime() + LOCK_TTL_MS) } },
        { upsert: true }
      );
      return;
    } catch (err) {
      if (err.code !== 11000) throw err;
      await sleep(25 + Math.random() * 50);
    }
  }
  throw new AppError('Server is busy, please try again', 503);
}

const releaseLock = (id) => lockCollection().updateOne({ _id: id }, { $set: { lockedUntil: null } });

// Runs `fn` while holding the named lock.
async function withLock(id, fn) {
  await acquireLock(id);
  try {
    return await fn();
  } finally {
    await releaseLock(id).catch((err) => console.error('Failed to release expense lock:', err.message));
  }
}

// Runs `fn` while holding the lock for `category` in the IST month containing `date`.
const withBudgetLock = (category, date, fn) => withLock(`${category}|${getIstMonthBounds(date).key}`, fn);

// Throws a 400 when adding `amount` in `category` on `date` would take the month's shared total above the limit, or when
// the category has no limit configured. Call inside withBudgetLock.
async function assertWithinLimit({ category, amount, date, excludeId }) {
  const limit = await getLimit(category);
  const { key } = getIstMonthBounds(date);
  if (!limit) {
    const err = new AppError(`No monthly limit is set for ${category}. Ask the superadmin to set one before adding ${category} expenses.`, 400);
    err.errorCode = 'CATEGORY_LIMIT_NOT_CONFIGURED';
    throw err;
  }
  const spent = await getSpentPaise(category, date, excludeId);
  const add = toPaise(amount);
  if (spent + add > limit.paise) {
    const remaining = Math.max(0, limit.paise - spent);
    const err = new AppError(
      remaining === 0
        ? `The monthly ${category} limit of ${inr(limit.paise)} has been reached for ${key}. No more ${category} expenses can be added this month.`
        : `This would exceed the monthly ${category} limit of ${inr(limit.paise)} for ${key}. Only ${inr(remaining)} is left this month (this expense is ${inr(add)}).`,
      400
    );
    err.errorCode = category === SNACKS_CATEGORY ? 'SNACKS_LIMIT_EXCEEDED' : 'CATEGORY_LIMIT_EXCEEDED';
    throw err;
  }
}

// Saves a category's limit (superadmin only, enforced by the route). Returns the old and new values for the audit log.
async function setLimit(category, monthlyLimit, user, now = new Date()) {
  const before = await getLimit(category);
  await ExpenseCategoryBudget.updateOne(
    { category },
    { $set: { monthlyLimit, updatedBy: user._id } },
    { upsert: true }
  );
  const spentPaise = await getSpentPaise(category, now);
  return {
    before: before ? { limit: before.paise / 100, source: before.source } : null,
    after: { limit: monthlyLimit, source: 'saved' },
    belowCurrentSpend: toPaise(monthlyLimit) < spentPaise,
    spent: spentPaise / 100,
    month: getIstMonthBounds(now).key,
    today: todayKey(now)
  };
}

module.exports = {
  SNACKS_CATEGORY, SNACKS_BOOTSTRAP_LIMIT, WARNING_PERCENT,
  getIstMonthBounds, getLimit, getSpentPaise, getOverview, withLock, withBudgetLock, assertWithinLimit, setLimit
};

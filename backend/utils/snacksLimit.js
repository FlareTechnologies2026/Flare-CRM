const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const { AppError } = require('../middleware/errorHandler');

// Shared (all users combined) monthly cap on the Snacks category, in rupees.
const SNACKS_CATEGORY = 'Snacks';
const SNACKS_MONTHLY_LIMIT = 2000;

// Month boundaries are always calendar months in IST (UTC+5:30, no DST), for both
// the running total and the reset.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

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

// Snacks spend for the IST month containing `date`. Soft-deleted expenses don't count.
async function getSnacksSpent(date, excludeId) {
  const { start, end } = getIstMonthBounds(date);
  const match = { category: SNACKS_CATEGORY, isActive: true, date: { $gte: start, $lt: end } };
  if (excludeId) match._id = { $ne: new mongoose.Types.ObjectId(String(excludeId)) };
  const [row] = await Expense.aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  return row ? row.total : 0;
}

async function getSnacksBudget(date = new Date()) {
  const { key } = getIstMonthBounds(date);
  const spent = await getSnacksSpent(date);
  return {
    month: key,
    limit: SNACKS_MONTHLY_LIMIT,
    spent,
    remaining: Math.max(0, SNACKS_MONTHLY_LIMIT - spent)
  };
}

// Tiny cross-process mutex (one lock document per month) so that "read the month's
// total, then insert" can't interleave across concurrent requests or server
// instances. A Mongo transaction alone doesn't prevent this: two snapshot reads can
// both pass and then insert different documents without conflicting.
const locks = mongoose.connection.collection('snackslocks');
const LOCK_TTL_MS = 15 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function acquireLock(id) {
  const deadline = Date.now() + 10 * 1000;
  while (Date.now() < deadline) {
    const now = new Date();
    try {
      // Matches only when free/expired; otherwise the upsert collides on _id.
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

async function releaseLock(id) {
  await locks.updateOne({ _id: id }, { $set: { lockedUntil: null } });
}

// Runs `fn` while holding the Snacks lock for the month containing `date`.
async function withSnacksLock(date, fn) {
  const id = `snacks-${getIstMonthBounds(date).key}`;
  await acquireLock(id);
  try {
    return await fn();
  } finally {
    await releaseLock(id).catch((err) => console.error('Failed to release snacks lock:', err));
  }
}

// Throws a 400 (code SNACKS_LIMIT_EXCEEDED) if adding `amount` on `date` would push
// the month's shared Snacks total above the cap. Call inside withSnacksLock.
async function assertSnacksWithinLimit({ amount, date, excludeId }) {
  const spent = await getSnacksSpent(date, excludeId);
  if (spent + Number(amount) > SNACKS_MONTHLY_LIMIT) {
    const remaining = Math.max(0, SNACKS_MONTHLY_LIMIT - spent);
    const err = new AppError(
      remaining === 0
        ? `The monthly Snacks limit of ₹${SNACKS_MONTHLY_LIMIT.toLocaleString('en-IN')} has been reached. No more Snacks expenses can be added this month.`
        : `This would exceed the monthly Snacks limit of ₹${SNACKS_MONTHLY_LIMIT.toLocaleString('en-IN')}. Only ₹${remaining.toLocaleString('en-IN')} is left this month.`,
      400
    );
    err.errorCode = 'SNACKS_LIMIT_EXCEEDED';
    throw err;
  }
}

module.exports = {
  SNACKS_CATEGORY,
  SNACKS_MONTHLY_LIMIT,
  getIstMonthBounds,
  getSnacksBudget,
  withSnacksLock,
  assertSnacksWithinLimit
};

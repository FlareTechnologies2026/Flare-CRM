// The cumulative leave bank. One shared balance per person: every IST month adds the policy's monthly credit, unused days
// carry forward for ever, and leave takes days out of the month it falls in.
//
//   credits  = LeaveLedger rows, created lazily and idempotently by ensureAccruals (no cron: see ensureAccruals)
//   debits   = never stored; derived on every read from Leave rows (Pending reserves, Approved uses), so reject / cancel /
//              expire / soft-delete give the days back exactly once, simply because the row stops matching
//   invariant: running[m] = running[m-1] + credit[m] - debit[m] must stay >= 0 for every month from the first month a request
//              touches to the end of the timeline. A month's credit is only spendable from that month on.
//
// This file is the only place with balance maths. Importing it has no side effects. All dates are IST keys (utils/istDate);
// every function that needs "now" takes it as a parameter so tests do not depend on the clock.
const Leave = require('../models/Leave');
const LeaveLedger = require('../models/LeaveLedger');
const User = require('../models/User');
const { AppError } = require('../middleware/errorHandler');
const { isWorkingDay } = require('../utils/leaveDays');
const { todayKey, monthKeyOf, storedDateToKey, addDays, daysBetween } = require('../utils/istDate');

const ACTIVE = ['Pending', 'Approved'];
const REGULAR_MAX_DAYS = 2; // more chargeable days than this must be applied for as longer leave
const MONTH_END_FROM_DAY = 25; // the month-end window: day 25 of a month through day 5 of the next
const MONTH_END_TO_DAY = 5;
const PROOF_REASONS = ['serious_health', 'emergency'];

// The month the category rules (paid sick leave that resets monthly, and unpaid leave) take over from the shared bank, or null
// while they are off. They need the bank to be on. Months before it stay under the legacy bank as read-only history.
const categoryStart = (policy) => (policy && policy.bankStartMonth && policy.categoryRulesStartMonth ? policy.categoryRulesStartMonth : null);

const fail = (message, status, errorCode) => {
  const err = new AppError(message, status);
  if (errorCode) err.errorCode = errorCode;
  return err;
};

// ---- months -----------------------------------------------------------------------------------------------------

const monthIndex = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const fromIndex = (i) => `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
const addMonths = (m, n) => fromIndex(monthIndex(m) + n);
const maxMonth = (a, b) => (a > b ? a : b);

const monthBounds = (month) => {
  const [y, m] = month.split('-').map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
};

const monthLabel = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const dayWord = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

// Days a leave takes out of each month: the stored split, or (legacy rows) all of it in the start date's month.
const rowMonthDays = (leave) =>
  (leave.monthDays && leave.monthDays.length
    ? leave.monthDays.map((m) => ({ month: m.month, days: m.days }))
    : [{ month: monthKeyOf(storedDateToKey(leave.startDate)), days: leave.days || 0 }]);

// ---- month-end documentation rule -------------------------------------------------------------------------------

// The chargeable (non-Sunday) days of the range that fall on day >= 25 or day <= 5 of their month. One predicate covers
// every month, year end and leap year; Sundays never count because they are not chargeable.
function monthEndWindowDays(startKey, endKey) {
  const out = [];
  const span = daysBetween(startKey, endKey);
  for (let i = 0; i <= span; i += 1) {
    const key = addDays(startKey, i);
    if (!isWorkingDay(key)) continue;
    const dom = Number(key.slice(8, 10));
    if (dom >= MONTH_END_FROM_DAY || dom <= MONTH_END_TO_DAY) out.push(key);
  }
  return out;
}

// Does this application need a supporting document? Decided here (server side) from the leave dates, never the submit date.
function documentationFor({ leaveType, startKey, endKey, reasonCategory }) {
  const windowDays = leaveType === 'longer' ? monthEndWindowDays(startKey, endKey) : [];
  const inWindow = windowDays.length > 0;
  const required = inWindow && PROOF_REASONS.includes(reasonCategory);
  let reason = null;
  if (required) {
    reason = reasonCategory === 'serious_health'
      ? 'This leave falls in the month-end period (25th to 5th) and is for a serious health reason, so medical proof is required.'
      : 'This leave falls in the month-end period (25th to 5th) and is for an emergency, so a supporting document is required.';
  }
  return { inWindow, windowDays, required, reason };
}

// ---- the timeline (pure) ----------------------------------------------------------------------------------------

// Builds the month-by-month running balance. A month with no accrual row gets the current rate instead: that is both the
// virtual credit for future months and the in-memory fallback if the ledger could not be written.
//   debits: Map month -> { approved, reserved }; extraDebits / extraCredits: [{ month, days }] (what-if rows).
function buildTimeline({ start, through, current, rate, creditSum = new Map(), accrualMonths = new Set(), debits = new Map(), extraDebits = [], extraCredits = [] }) {
  const clamp = (m) => (m < start ? start : m);
  const credit = new Map();
  for (const [m, d] of creditSum) credit.set(clamp(m), (credit.get(clamp(m)) || 0) + d);
  for (const { month, days } of extraCredits) credit.set(clamp(month), (credit.get(clamp(month)) || 0) + days);
  const used = new Map();
  const bump = (m, field, n) => {
    const key = clamp(m);
    const cur = used.get(key) || { approved: 0, reserved: 0 };
    cur[field] += n;
    used.set(key, cur);
  };
  for (const [m, v] of debits) { bump(m, 'approved', v.approved); bump(m, 'reserved', v.reserved); }
  for (const { month, days } of extraDebits) bump(month, 'reserved', days);

  let last = maxMonth(maxMonth(through || start, current), start);
  for (const m of used.keys()) last = maxMonth(last, m);
  if (start > last) return [];

  const months = [];
  let running = 0;
  for (let m = start; m <= last; m = addMonths(m, 1)) {
    const c = (credit.get(m) || 0) + (accrualMonths.has(m) ? 0 : rate);
    const u = used.get(m) || { approved: 0, reserved: 0 };
    const opening = running;
    running = opening + c - u.approved - u.reserved;
    months.push({ month: m, opening, credit: c, approved: u.approved, reserved: u.reserved, debit: u.approved + u.reserved, closing: running });
  }
  return months;
}

// First month at or after `from` where the running balance is negative (or undefined).
const firstShortfall = (months, from) => months.find((e) => e.month >= from && e.closing < 0);

// Days that could still be taken without breaching any month from `from` on.
function availableFrom(months, from) {
  const rest = months.filter((e) => e.month >= from);
  if (!rest.length) return 0;
  return Math.max(0, Math.min(...rest.map((e) => e.closing)));
}

// ---- loading ----------------------------------------------------------------------------------------------------

const eligible = (user) => !!user && user.isActive !== false && !user.isServiceAccount;
const entitlementStart = (user, bankStartMonth) => (eligible(user) ? maxMonth(bankStartMonth, monthKeyOf(todayKey(user.createdAt))) : null);
const loadUser = (userId) => User.findById(userId).select('createdAt isActive isServiceAccount').lean();

let ledgerReady = null;
// Makes sure the unique key index exists before the first insert, whatever the autoIndex setting.
const ensureLedgerIndexes = () => {
  if (!ledgerReady) ledgerReady = LeaveLedger.init().catch((err) => { ledgerReady = null; throw err; });
  return ledgerReady;
};

// The last month the legacy bank runs to: the current month, or the month before the category rules start.
const legacyCurrent = (policy, current) => {
  const cut = categoryStart(policy);
  return cut && addMonths(cut, -1) < current ? addMonths(cut, -1) : current;
};

const isDuplicate = (err) => err && (err.code === 11000 || (Array.isArray(err.writeErrors) && err.writeErrors.length > 0 && err.writeErrors.every((e) => (e.code || (e.err && e.err.code)) === 11000)));

// Credits every missing month from the person's start month to the current IST month, exactly once. No cron and no lock:
// each credit is an upsert on the unique key `accrual:<userId>:<month>` with $setOnInsert, so concurrent callers and
// repeated reads collide harmlessly (duplicate-key errors mean "already credited"). The rate is frozen at creation.
async function ensureAccruals(userId, { now = new Date(), policy, user } = {}) {
  if (!policy || !policy.bankStartMonth) return 0;
  const person = user || await loadUser(userId);
  const start = entitlementStart(person, policy.bankStartMonth);
  const current = legacyCurrent(policy, monthKeyOf(todayKey(now))); // legacy credits stop where the category rules start
  if (!start || start > current) return 0;
  await ensureLedgerIndexes();
  const have = new Set((await LeaveLedger.find({ user: userId, kind: 'accrual', month: { $gte: start, $lte: current } }).select('month').lean()).map((r) => r.month));
  const missing = [];
  for (let m = start; m <= current; m = addMonths(m, 1)) if (!have.has(m)) missing.push(m);
  if (!missing.length) return 0;
  try {
    await LeaveLedger.bulkWrite(missing.map((month) => ({
      updateOne: {
        filter: { key: `accrual:${String(userId)}:${month}` },
        update: { $setOnInsert: { user: userId, kind: 'accrual', month, days: policy.regularAllowanceDays, reason: 'Monthly credit' } },
        upsert: true
      }
    })), { ordered: false });
  } catch (err) {
    if (!isDuplicate(err)) console.error('[leaves] could not write monthly credits; balances are computed in memory:', err.message);
  }
  return missing.length;
}

// The bank for one person, as a running timeline. `rebuild({ extraDebits, extraCredits })` re-runs the maths on the same
// loaded data for what-if questions (a new request, an approval, an adjustment) without another round trip.
async function getBankTimeline({ userId, policy, now = new Date(), excludeId, through, user }) {
  const person = user || await loadUser(userId);
  const cut = categoryStart(policy);
  const current = legacyCurrent(policy, monthKeyOf(todayKey(now)));
  const start = entitlementStart(person, policy.bankStartMonth);
  if (!start) return { active: true, eligible: false, start: null, current, months: [], rebuild: () => [] };
  await ensureAccruals(userId, { now, policy, user: person });

  // legacy rows only: paid sick credits (category 'sick') belong to the sick timeline, and the legacy bank ends at the cutover
  const ledger = await LeaveLedger.find({ user: userId, category: { $exists: false }, ...(cut ? { month: { $lt: cut } } : {}) }).select('kind month days').lean();
  const creditSum = new Map();
  const accrualMonths = new Set();
  for (const row of ledger) {
    creditSum.set(row.month, (creditSum.get(row.month) || 0) + row.days);
    if (row.kind === 'accrual') accrualMonths.add(row.month);
  }

  const query = {
    user: userId, isActive: true, status: { $in: ACTIVE }, endDate: { $gte: monthBounds(policy.bankStartMonth).start },
    $or: [{ leaveType: 'monthly_paid', category: { $ne: 'unpaid' } }, { leaveType: 'longer', chargedToBank: true }]
  };
  if (excludeId) query._id = { $ne: excludeId };
  const rows = await Leave.find(query).select('status days monthDays startDate').lean();
  const debits = new Map();
  for (const row of rows) {
    for (const part of rowMonthDays(row)) {
      if (part.month < policy.bankStartMonth) continue; // before the bank started: not charged
      if (cut && part.month >= cut) continue; // from the cutover on, the category rules decide (sick bucket, or unpaid)
      const cur = debits.get(part.month) || { approved: 0, reserved: 0 };
      if (row.status === 'Approved') cur.approved += part.days; else cur.reserved += part.days;
      debits.set(part.month, cur);
    }
  }

  const rate = policy.regularAllowanceDays;
  const rebuild = ({ extraDebits = [], extraCredits = [], upTo } = {}) => buildTimeline({ start, through: upTo || through, current, rate, creditSum, accrualMonths, debits, extraDebits, extraCredits });
  return { active: true, eligible: true, start, current, rate, months: rebuild(), rebuild };
}

// ---- summaries for the API --------------------------------------------------------------------------------------

// Same keys the per-month cap always returned, plus the bank's own.
function monthSummary(timeline, month) {
  const e = timeline.months.find((x) => x.month === month);
  if (!e) return { month, allowance: 0, used: 0, reserved: 0, remaining: 0, carriedForward: 0, creditedThisMonth: 0, bankActive: true };
  return {
    month,
    allowance: Math.max(0, e.opening + e.credit),
    used: e.approved,
    reserved: e.reserved,
    remaining: availableFrom(timeline.months, month),
    carriedForward: e.opening,
    creditedThisMonth: e.credit,
    bankActive: true
  };
}

async function bankUsage({ userId, month, policy, now, user }) {
  const timeline = await getBankTimeline({ userId, policy, now, through: month, user });
  return monthSummary(timeline, month);
}

// Can this person take these days (per month) on top of what is already booked? Returns { error, before, after }.
// `excludeId` leaves one existing row out (the leave being approved).
async function checkBankRequest({ userId, monthDays, policy, now, excludeId, user }) {
  const cut = categoryStart(policy);
  const parts = monthDays.filter((p) => p.month >= policy.bankStartMonth && (!cut || p.month < cut)).sort((a, b) => (a.month < b.month ? -1 : 1));
  if (!parts.length) return { error: null, parts, before: [], after: [] };
  const timeline = await getBankTimeline({ userId, policy, now, excludeId, through: parts[parts.length - 1].month, user });
  if (!timeline.eligible) {
    return { error: { code: 'BANK_NOT_ELIGIBLE', message: 'This account does not earn leave, so leave cannot be requested for it.' }, parts, before: [], after: [] };
  }
  const before = timeline.months;
  const after = timeline.rebuild({ extraDebits: parts, upTo: parts[parts.length - 1].month });
  const bad = firstShortfall(after, parts[0].month);
  let error = null;
  if (bad) {
    const mine = parts.find((p) => p.month === bad.month);
    if (mine) {
      const needed = parts.filter((p) => p.month <= bad.month).reduce((s, p) => s + p.days, 0);
      const left = Math.max(0, (before.find((e) => e.month === bad.month) || { closing: 0 }).closing);
      error = {
        code: 'BANK_EXCEEDED',
        message: `Not enough leave balance. By the end of ${monthLabel(bad.month)} you have ${dayWord(left)} of leave left and this request needs ${dayWord(needed)}. `
          + 'Leave earned in later months cannot be used before those months.'
      };
    } else {
      error = { code: 'BANK_EXCEEDED', message: `This would leave a leave you already booked in ${monthLabel(bad.month)} without enough balance. Cancel or shorten that leave first.` };
    }
  }
  return { error, parts, before, after, timeline };
}

// The "bank" block of a preview.
function previewBlock(timeline, check, current) {
  const now = monthSummary(timeline, current);
  return {
    active: true,
    month: current,
    carriedForward: now.carriedForward,
    creditedThisMonth: now.creditedThisMonth,
    used: now.used,
    reserved: now.reserved,
    available: now.remaining,
    availableAfter: check.after.length ? availableFrom(check.after, current) : now.remaining,
    projection: check.parts.map((p) => {
      const b = check.before.find((e) => e.month === p.month);
      const a = check.after.find((e) => e.month === p.month);
      return { month: p.month, carriedForward: b ? b.opening : 0, credit: b ? b.credit : 0, used: b ? b.approved : 0, reserved: b ? b.reserved : 0, requested: p.days, closingAfter: a ? a.closing : 0 };
    })
  };
}

// ---- paid sick leave (category rules, from the cutover month on) --------------------------------------------------

// Pure. Every month stands alone: credit - approved - reserved, with NO carry-over, so the monthly reset needs no write at
// all (last month's leftover is simply never read). A month with no sick credit row yet gets the current rate (future months,
// or the in-memory fallback if the ledger could not be written). Months before `start` have no credit.
//   debits: Map month -> { approved, reserved }; extraDebits / extraCredits: [{ month, days }] (what-if rows).
function buildSickTimeline({ start, through, current, rate, creditSum = new Map(), accrualMonths = new Set(), debits = new Map(), extraDebits = [], extraCredits = [] }) {
  const used = new Map();
  const bump = (m, field, n) => {
    const cur = used.get(m) || { approved: 0, reserved: 0 };
    cur[field] += n;
    used.set(m, cur);
  };
  for (const [m, v] of debits) { bump(m, 'approved', v.approved); bump(m, 'reserved', v.reserved); }
  for (const { month, days } of extraDebits) bump(month, 'reserved', days);
  const credit = new Map(creditSum);
  for (const { month, days } of extraCredits) credit.set(month, (credit.get(month) || 0) + days);

  let first = start;
  let last = maxMonth(maxMonth(through || start, current), start);
  for (const m of [...used.keys(), ...credit.keys()]) { if (m < first) first = m; if (m > last) last = m; }
  const months = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) {
    const c = (credit.get(m) || 0) + (m >= start && !accrualMonths.has(m) ? rate : 0);
    const u = used.get(m) || { approved: 0, reserved: 0 };
    months.push({ month: m, opening: 0, credit: c, approved: u.approved, reserved: u.reserved, debit: u.approved + u.reserved, closing: c - u.approved - u.reserved });
  }
  return months;
}

// Credits every missing month from the person's start month (the cutover, or their joining month if later) to the current
// IST month with the paid sick days, exactly once, with the same lazy idempotent upsert as the legacy bank. No cron, no lock.
async function ensureSickAccruals(userId, { now = new Date(), policy, user } = {}) {
  const cut = categoryStart(policy);
  if (!cut) return 0;
  const person = user || await loadUser(userId);
  const start = entitlementStart(person, cut);
  const current = monthKeyOf(todayKey(now));
  if (!start || start > current) return 0;
  await ensureLedgerIndexes();
  const have = new Set((await LeaveLedger.find({ user: userId, kind: 'accrual', category: 'sick', month: { $gte: start, $lte: current } }).select('month').lean()).map((r) => r.month));
  const missing = [];
  for (let m = start; m <= current; m = addMonths(m, 1)) if (!have.has(m)) missing.push(m);
  if (!missing.length) return 0;
  try {
    await LeaveLedger.bulkWrite(missing.map((month) => ({
      updateOne: {
        filter: { key: `accrual:${String(userId)}:sick:${month}` },
        update: { $setOnInsert: { user: userId, kind: 'accrual', category: 'sick', month, days: policy.sickMonthlyDays, reason: 'Monthly paid sick leave' } },
        upsert: true
      }
    })), { ordered: false });
  } catch (err) {
    if (!isDuplicate(err)) console.error('[leaves] could not write sick leave credits; balances are computed in memory:', err.message);
  }
  return missing.length;
}

// The paid sick balance of one person as month-by-month figures. `rebuild({ extraDebits, extraCredits })` answers what-if
// questions (a new request, an approval, an adjustment) on the same loaded data.
async function getSickTimeline({ userId, policy, now = new Date(), excludeId, through, user }) {
  const cut = categoryStart(policy);
  const person = user || await loadUser(userId);
  const current = monthKeyOf(todayKey(now));
  const start = cut ? entitlementStart(person, cut) : null;
  if (!start) return { active: !!cut, eligible: false, start: null, current, months: [], rebuild: () => [] };
  await ensureSickAccruals(userId, { now, policy, user: person });

  const ledger = await LeaveLedger.find({ user: userId, category: 'sick' }).select('kind month days').lean();
  const creditSum = new Map();
  const accrualMonths = new Set();
  for (const row of ledger) {
    creditSum.set(row.month, (creditSum.get(row.month) || 0) + row.days);
    if (row.kind === 'accrual') accrualMonths.add(row.month);
  }

  // Only sick-labelled rows are charged. Older paid / unlabelled rows are not (they are flagged by the reconciliation), and
  // unpaid leave is never charged.
  const query = { user: userId, isActive: true, status: { $in: ACTIVE }, category: 'sick', endDate: { $gte: monthBounds(cut).start } };
  if (excludeId) query._id = { $ne: excludeId };
  const rows = await Leave.find(query).select('status days monthDays startDate').lean();
  const debits = new Map();
  for (const row of rows) {
    for (const part of rowMonthDays(row)) {
      if (part.month < cut) continue;
      const cur = debits.get(part.month) || { approved: 0, reserved: 0 };
      if (row.status === 'Approved') cur.approved += part.days; else cur.reserved += part.days;
      debits.set(part.month, cur);
    }
  }
  const rate = policy.sickMonthlyDays;
  const rebuild = ({ extraDebits = [], extraCredits = [], upTo } = {}) => buildSickTimeline({ start, through: upTo || through, current, rate, creditSum, accrualMonths, debits, extraDebits, extraCredits });
  return { active: true, eligible: true, start, current, rate, months: rebuild(), rebuild };
}

const resetsOn = (month) => `${addMonths(month, 1)}-01`;

// One month of the sick timeline in the shape the screens use.
function sickSummary(timeline, month) {
  const e = timeline.months.find((x) => x.month === month);
  const credit = e ? e.credit : 0;
  return { month, monthlyDays: credit, used: e ? e.approved : 0, reserved: e ? e.reserved : 0, remaining: e ? Math.max(0, e.closing) : 0, resetsOn: resetsOn(month) };
}

async function sickUsage({ userId, month, policy, now, user }) {
  const timeline = await getSickTimeline({ userId, policy, now, through: month, user });
  return { ...sickSummary(timeline, month), eligible: timeline.eligible };
}

// Can this person take these days (per month) as paid sick leave on top of what is already booked? Each month stands alone.
// Returns { error, parts, before, after, timeline }. `excludeId` leaves one existing row out (the leave being approved).
async function checkSickRequest({ userId, monthDays, policy, now, excludeId, user }) {
  const cut = categoryStart(policy);
  const parts = monthDays.filter((p) => p.month >= cut).sort((a, b) => (a.month < b.month ? -1 : 1));
  if (!parts.length) return { error: null, parts, before: [], after: [] };
  const timeline = await getSickTimeline({ userId, policy, now, excludeId, through: parts[parts.length - 1].month, user });
  if (!timeline.eligible) {
    return { error: { code: 'SICK_NOT_ELIGIBLE', message: 'This account does not earn paid sick leave, so it cannot be requested for it.' }, parts, before: [], after: [], timeline };
  }
  const before = timeline.months;
  const after = timeline.rebuild({ extraDebits: parts, upTo: parts[parts.length - 1].month });
  let error = null;
  for (const p of parts) {
    const a = after.find((e) => e.month === p.month);
    if (a && a.closing < 0) {
      const b = before.find((e) => e.month === p.month);
      const left = Math.max(0, b ? b.closing : 0);
      error = {
        code: 'SICK_EXCEEDED',
        message: left === 0
          ? `You have no paid sick days left in ${monthLabel(p.month)}. Apply for the remaining days as unpaid leave.`
          : `You have ${dayWord(left)} of paid sick leave left in ${monthLabel(p.month)}. Apply for the remaining days as unpaid leave.`
      };
      break;
    }
  }
  return { error, parts, before, after, timeline };
}

// The "sick" block of a preview and of the balance.
function sickBlock(timeline, check, month) {
  return {
    ...sickSummary(timeline, month),
    projection: (check.parts || []).map((p) => {
      const b = check.before.find((e) => e.month === p.month);
      const a = check.after.find((e) => e.month === p.month);
      return { month: p.month, credit: b ? b.credit : 0, used: b ? b.approved : 0, reserved: b ? b.reserved : 0, requested: p.days, closingAfter: a ? a.closing : 0 };
    })
  };
}

// ---- statement --------------------------------------------------------------------------------------------------

async function statement({ userId, policy, now = new Date() }) {
  const timeline = await getBankTimeline({ userId, policy, now });
  if (!timeline.eligible) return { bankActive: true, eligible: false, months: [], credits: [], leaves: [] };
  const cut = categoryStart(policy);
  const credits = await LeaveLedger.find({ user: userId }).sort({ month: 1, createdAt: 1 }).select('kind month days category reason createdAt').lean();
  const leaves = await Leave.find({
    user: userId, isActive: true, status: { $in: ACTIVE }, endDate: { $gte: monthBounds(policy.bankStartMonth).start },
    $or: [{ leaveType: 'monthly_paid' }, { leaveType: 'longer', chargedToBank: true }, ...(cut ? [{ category: { $in: ['sick', 'unpaid'] } }] : [])]
  }).sort({ startDate: 1 }).select('leaveType category status startDate endDate days monthDays').lean();
  const sick = cut ? await getSickTimeline({ userId, policy, now }) : null;
  return {
    bankActive: true,
    eligible: true,
    startMonth: timeline.start,
    months: timeline.months,
    ...(cut ? { categoryRules: { startMonth: cut, sickMonthlyDays: policy.sickMonthlyDays, sickMonths: sick && sick.eligible ? sick.months : [] } } : {}),
    credits: credits.map((c) => ({ kind: c.kind, month: c.month, days: c.days, ...(c.category ? { category: c.category } : {}), reason: c.reason || '', createdAt: c.createdAt })),
    leaves: leaves.map((l) => ({ _id: l._id, leaveType: l.leaveType, category: l.category || null, status: l.status, startKey: storedDateToKey(l.startDate), endKey: storedDateToKey(l.endDate), days: l.days, monthDays: rowMonthDays(l) }))
  };
}

// ---- reconciliation (read-only dry run) -------------------------------------------------------------------------

// For a candidate start month: what each active person's bank would look like if it started then, from existing Leave rows.
// Reads only. Never calls ensureAccruals. Lists what cannot be reconstructed instead of guessing.
// With `cutoverMonth` it also answers, per person, what moving to the category rules in that month would do: the legacy shared
// balance that lapses, and the existing rows from that month on split by label. It still writes nothing.
async function reconcile({ startMonth, cutoverMonth, policy, now = new Date() }) {
  const current = monthKeyOf(todayKey(now));
  if (cutoverMonth) {
    if (!policy.bankStartMonth) throw fail('The leave bank must be active before the category rules can start.', 409, 'BANK_NOT_ACTIVE');
    if (cutoverMonth > current) throw fail('The cutover month cannot be in the future.', 400, 'CUTOVER_IN_FUTURE');
    if (cutoverMonth < policy.bankStartMonth) throw fail('The cutover month cannot be before the leave bank start month.', 400, 'CUTOVER_BEFORE_BANK');
    startMonth = policy.bankStartMonth;
  }
  if (startMonth > current) throw fail('The start month cannot be in the future.', 400, 'START_IN_FUTURE');
  const users = await User.find({ isActive: { $ne: false }, isServiceAccount: { $ne: true } }).select('firstName lastName createdAt').lean();
  const rows = await Leave.find({ isActive: true, status: { $in: ACTIVE }, endDate: { $gte: monthBounds(startMonth).start } })
    .select('user leaveType category monthDays days startDate endDate status chargedToBank').lean();
  const legacyLedger = cutoverMonth ? await LeaveLedger.find({ category: { $exists: false }, month: { $lt: cutoverMonth } }).select('user kind month days').lean() : [];
  const ledgerByUser = new Map();
  for (const r of legacyLedger) {
    const k = String(r.user);
    if (!ledgerByUser.has(k)) ledgerByUser.set(k, []);
    ledgerByUser.get(k).push(r);
  }
  const byUser = new Map();
  for (const row of rows) {
    const key = String(row.user);
    if (!byUser.has(key)) byUser.set(key, []);
    byUser.get(key).push(row);
  }
  const out = [];
  for (const u of users) {
    const start = entitlementStart(u, startMonth);
    const mine = byUser.get(String(u._id)) || [];
    const debits = new Map();
    let legacyRows = 0;
    let longerUncharged = 0;
    for (const row of mine) {
      if (row.leaveType === 'longer') { if (row.chargedToBank !== true) longerUncharged += 1; continue; }
      if (!row.monthDays || !row.monthDays.length) legacyRows += 1;
      for (const part of rowMonthDays(row)) {
        if (part.month < startMonth) continue;
        const cur = debits.get(part.month) || { approved: 0, reserved: 0 };
        if (row.status === 'Approved') cur.approved += part.days; else cur.reserved += part.days;
        debits.set(part.month, cur);
      }
    }
    const months = buildTimeline({ start, through: current, current, rate: policy.regularAllowanceDays, debits });
    const nowEntry = months.find((e) => e.month === current);
    const debited = [...debits.values()].reduce((s, v) => s + v.approved + v.reserved, 0);
    const flags = [];
    if (monthKeyOf(todayKey(u.createdAt)) > startMonth) flags.push('CREATED_AFTER_START');
    if (months.some((e) => e.closing < 0)) flags.push('NEGATIVE_BALANCE');
    if (legacyRows) flags.push('LEGACY_ROWS_WITHOUT_MONTH_SPLIT');
    if (longerUncharged) flags.push('LONGER_LEAVE_NOT_CHARGED');

    let categoryRules;
    if (cutoverMonth) {
      // the legacy bank as it stands at the end of the month before the cutover (real credits and adjustments, existing debits)
      const lastLegacy = addMonths(cutoverMonth, -1);
      const creditSum = new Map();
      const accrualMonths = new Set();
      for (const r of ledgerByUser.get(String(u._id)) || []) {
        creditSum.set(r.month, (creditSum.get(r.month) || 0) + r.days);
        if (r.kind === 'accrual') accrualMonths.add(r.month);
      }
      const legacyDebits = new Map();
      const byLabel = { sick: 0, unpaid: 0, paid: 0, unlabelled: 0 };
      let spans = false;
      for (const row of mine) {
        const parts = rowMonthDays(row);
        const before = parts.some((p) => p.month < cutoverMonth);
        const after = parts.filter((p) => p.month >= cutoverMonth);
        if (before && after.length) spans = true;
        if (row.leaveType === 'monthly_paid' || row.chargedToBank === true) {
          for (const p of parts) {
            if (p.month < startMonth || p.month >= cutoverMonth) continue;
            const cur = legacyDebits.get(p.month) || { approved: 0, reserved: 0 };
            if (row.status === 'Approved') cur.approved += p.days; else cur.reserved += p.days;
            legacyDebits.set(p.month, cur);
          }
        }
        const label = ['sick', 'unpaid', 'paid'].includes(row.category) ? row.category : 'unlabelled';
        byLabel[label] += after.reduce((s, p) => s + p.days, 0);
      }
      const legacy = buildTimeline({ start, through: lastLegacy, current: lastLegacy, rate: policy.regularAllowanceDays, creditSum, accrualMonths, debits: legacyDebits });
      const atCutover = legacy.find((e) => e.month === lastLegacy);
      const legacyBalance = atCutover ? atCutover.closing : 0;
      const catFlags = [];
      if (legacyBalance > 0) catFlags.push('LEGACY_BALANCE_LAPSES');
      if (byLabel.paid + byLabel.unlabelled > 0) catFlags.push('PAID_OR_UNLABELLED_ROWS_AFTER_CUTOVER');
      if (spans) catFlags.push('SPANS_CUTOVER');
      flags.push(...catFlags);
      categoryRules = { cutoverMonth, legacyBalanceAtCutover: legacyBalance, rowsFromCutover: byLabel, flags: catFlags };
    }
    out.push({
      ...(categoryRules ? { categoryRules } : {}),
      userId: u._id,
      name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
      entitlementStart: start,
      monthsCredited: months.filter((e) => e.month <= current).length,
      credits: months.filter((e) => e.month <= current).reduce((s, e) => s + e.credit, 0),
      debited,
      balance: nowEntry ? nowEntry.closing : 0,
      available: months.length ? availableFrom(months, current) : 0,
      legacyRows,
      longerUncharged,
      flags
    });
  }
  return {
    startMonth, current, monthlyCredit: policy.regularAllowanceDays, users: out, flagged: out.filter((r) => r.flags.length).length,
    ...(cutoverMonth ? { cutoverMonth, sickMonthlyDays: policy.sickMonthlyDays, lapsing: out.filter((r) => r.categoryRules && r.categoryRules.legacyBalanceAtCutover > 0).length } : {})
  };
}

module.exports = {
  ACTIVE, REGULAR_MAX_DAYS, MONTH_END_FROM_DAY, MONTH_END_TO_DAY, PROOF_REASONS,
  addMonths, monthBounds, monthLabel, dayWord, rowMonthDays,
  monthEndWindowDays, documentationFor,
  categoryStart, buildTimeline, firstShortfall, availableFrom,
  buildSickTimeline, ensureSickAccruals, getSickTimeline, sickSummary, sickUsage, checkSickRequest, sickBlock,
  ensureAccruals, ensureLedgerIndexes, getBankTimeline, monthSummary, bankUsage, checkBankRequest, previewBlock,
  statement, reconcile, isDuplicate, entitlementStart
};

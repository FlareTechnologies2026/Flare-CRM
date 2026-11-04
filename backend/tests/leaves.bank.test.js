// The cumulative leave bank: lazy idempotent credits, carry-over, one shared balance, routing, lifecycle, concurrency,
// adjustments and the reconciliation dry run. In-memory MongoDB; "now" is injected so the real clock never matters.
// Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./leavesHttp');

const Leave = require('../models/Leave');
const LeaveLedger = require('../models/LeaveLedger');
const LeavePolicy = require('../models/LeavePolicy');
const leaves = require('../services/leaves');
const bank = require('../services/leaveBank');
const { addDays, weekdayOf, todayKey, monthKeyOf } = require('../utils/istDate');

let app;
let ann;
let boss;
const at = (key) => new Date(`${key}T06:00:00Z`);
const APR = at('2099-04-01'); // the first month of the bank in most tests
const MAY = at('2099-05-01');
const JUN = at('2099-06-01');
const MON_APR = H.firstMonday('2099-04');
const MON_MAY = H.firstMonday('2099-05');
const MON_JUN = H.firstMonday('2099-06');

before(async () => { app = await H.start(); H.mockMail(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.reset();
  ann = await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE });
  boss = await H.mkUser('boss@x.com', { role: 'superadmin' });
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2099-04' } }, { upsert: true });
});

const rejects = (promise, status, code) => assert.rejects(promise, (e) => { assert.equal(e.statusCode, status); if (code) assert.equal(e.errorCode, code); return true; });
const apply = (user, startKey, endKey, now, over = {}) => leaves.createLeave({
  user, leaveType: 'monthly_paid', category: 'paid', startKey, endKey: endKey || startKey, reason: 'Family event', now, ...over
});
const longer = (user, startKey, endKey, now, over = {}) => apply(user, startKey, endKey, now, {
  leaveType: 'longer', reasonCategory: 'personal_planned', reason: 'A planned trip that has been arranged for a long time', ...over
});
const balance = (user, now, month) => leaves.getBalance({ userId: user._id, month, now });
const ledgerCount = (user) => LeaveLedger.countDocuments({ user: user._id, kind: 'accrual' });

// ---- R1: carry-over scenarios -----------------------------------------------------------------------------------

test('scenario A: April +2, use 1 -> carry 1; May has 3 available', async () => {
  await apply(ann, MON_APR, MON_APR, APR);
  const may = await balance(ann, MAY);
  assert.equal(may.remaining, 3);
  assert.equal(may.carriedForward, 1);
  assert.equal(may.creditedThisMonth, 2);
});

test('scenario B: use 1 in April and 1 in May -> May closes at 2; June has 4', async () => {
  await apply(ann, MON_APR, MON_APR, APR);
  await apply(ann, MON_MAY, MON_MAY, APR); // booked early against May's own credit
  assert.equal((await balance(ann, MAY)).remaining, 2);
  assert.equal((await balance(ann, JUN)).remaining, 4);
});

test('scenario C: use 1 in April and 2 in May -> May closes at 1; June has 3', async () => {
  await apply(ann, MON_APR, MON_APR, APR);
  await apply(ann, MON_MAY, addDays(MON_MAY, 1), APR);
  assert.equal((await balance(ann, MAY)).remaining, 1);
  assert.equal((await balance(ann, JUN)).remaining, 3);
});

// ---- R2: lazy, idempotent credit --------------------------------------------------------------------------------

test('first visit after six months credits every month once; repeated and parallel reads add nothing', async () => {
  const sept = at('2099-09-10');
  assert.equal((await balance(ann, sept)).remaining, 12); // April..September
  for (let i = 0; i < 5; i += 1) await balance(ann, sept);
  await Promise.all(Array.from({ length: 20 }, () => bank.ensureAccruals(ann._id, { now: sept, policy: { bankStartMonth: '2099-04', regularAllowanceDays: 2 } })));
  await Promise.all(Array.from({ length: 20 }, () => balance(ann, sept)));
  assert.equal(await ledgerCount(ann), 6);
  assert.equal((await balance(ann, sept)).remaining, 12);
});

test('year end and leap year: Nov -> Jan and Jan -> Mar 2096 each credit one row per month', async () => {
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2098-11' } });
  assert.equal((await balance(ann, at('2099-01-10'))).remaining, 6);
  assert.equal(await ledgerCount(ann), 3);
  await H.reset();
  ann = await H.mkUser('ann2@x.com', { permissions: H.EMPLOYEE });
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2096-01' } }, { upsert: true });
  assert.equal((await balance(ann, at('2096-03-01'))).remaining, 6);
  assert.deepEqual((await LeaveLedger.find({ user: ann._id }).sort({ month: 1 }).lean()).map((r) => r.month), ['2096-01', '2096-02', '2096-03']);
});

test('a changed monthly rate does not touch credits already given', async () => {
  assert.equal((await balance(ann, APR)).remaining, 2);
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { regularAllowanceDays: 3 } });
  assert.equal((await balance(ann, MAY)).remaining, 5); // April stays 2, May is 3
  const rows = await LeaveLedger.find({ user: ann._id }).sort({ month: 1 }).lean();
  assert.deepEqual(rows.map((r) => r.days), [2, 3]);
});

test('a person created mid-period starts at their own month; a service account earns nothing', async () => {
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2020-01' } });
  const sept = at('2099-09-10');
  const svc = await H.mkUser('svc@x.com', { isServiceAccount: true });
  const nowKey = monthKeyOf(todayKey());
  const born = await leaves.getBalance({ userId: ann._id, month: nowKey });
  assert.equal(born.creditedThisMonth, 2);
  assert.equal(born.carriedForward, 0); // created now: nothing before this month
  assert.equal(await ledgerCount(ann), 1);
  assert.equal((await balance(svc, sept)).remaining, 0);
  assert.equal(await ledgerCount(svc), 0);
});

test('bank off: the old per-month cap runs unchanged; the start month is fixed once credits exist', async () => {
  await LeavePolicy.deleteMany({});
  await apply(ann, MON_APR, addDays(MON_APR, 1), APR, { category: undefined });
  await rejects(apply(ann, addDays(MON_APR, 2), addDays(MON_APR, 2), APR, { category: undefined }), 400, 'ALLOWANCE_EXCEEDED');
  assert.equal((await balance(ann, APR)).bankActive, undefined);

  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2099-04' } }, { upsert: true });
  await balance(ann, APR); // credits April
  await rejects(leaves.setPolicy({ bankStartMonth: '2099-03' }, boss, APR), 409, 'BANK_START_LOCKED');
  await rejects(leaves.setPolicy({ bankStartMonth: '2099-05' }, boss, APR), 400, 'BANK_START_IN_FUTURE');
  const same = await leaves.setPolicy({ bankStartMonth: '2099-04' }, boss, APR);
  assert.equal(same.after.bankStartMonth, '2099-04');
});

// ---- R3 / D4: one shared bank -----------------------------------------------------------------------------------

test('sick and paid draw from the same balance, in any mix of five', async () => {
  await apply(ann, MON_JUN, addDays(MON_JUN, 1), JUN, { category: 'sick' });
  await apply(ann, addDays(MON_JUN, 7), addDays(MON_JUN, 8), JUN, { category: 'paid' });
  await apply(ann, addDays(MON_JUN, 14), addDays(MON_JUN, 14), JUN, { category: 'sick' });
  const b = await balance(ann, JUN); // April + May + June = 6, five taken
  assert.equal(b.remaining, 1);
  await apply(ann, addDays(MON_JUN, 15), addDays(MON_JUN, 15), JUN, { category: 'paid' });
  await rejects(apply(ann, addDays(MON_JUN, 21), addDays(MON_JUN, 21), JUN, { category: 'sick' }), 400, 'BANK_EXCEEDED');
});

test('a longer leave of 4 against a balance of 4 leaves 0; 5 is refused; no overdraft', async () => {
  const may = await longer(ann, MON_MAY, addDays(MON_MAY, 3), MAY); // April + May = 4
  assert.equal(may.days, 4);
  assert.equal(may.chargedToBank, true);
  assert.equal((await balance(ann, MAY)).remaining, 0);
  await rejects(apply(ann, addDays(MON_MAY, 8), addDays(MON_MAY, 8), MAY), 400, 'BANK_EXCEEDED');
  await H.reset();
  ann = await H.mkUser('ann3@x.com', { permissions: H.EMPLOYEE });
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2099-04' } }, { upsert: true });
  await rejects(longer(ann, MON_MAY, addDays(MON_MAY, 4), MAY), 400, 'BANK_EXCEEDED');
});

test('future months use their own credit only: no borrowing from months not yet accrued, no overdrawing a later month', async () => {
  await longer(ann, MON_APR, addDays(MON_APR, 1), APR);
  await rejects(apply(ann, addDays(MON_APR, 2), addDays(MON_APR, 2), APR), 400, 'BANK_EXCEEDED'); // April has only its own 2
  await H.reset();
  ann = await H.mkUser('ann4@x.com', { permissions: H.EMPLOYEE });
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2099-04' } }, { upsert: true });

  await longer(ann, MON_JUN, addDays(MON_JUN, 5), APR); // 6 days in June: April + May + June credits exactly
  // one more day in April would leave June 1 short: refused, and the message names the booking it would break
  await assert.rejects(apply(ann, MON_APR, MON_APR, APR), (e) => { assert.equal(e.errorCode, 'BANK_EXCEEDED'); assert.match(e.message, /already booked/); return true; });
  // 3 days in April is refused even though June has credit: April's credit is not June's
  await H.reset();
  ann = await H.mkUser('ann5@x.com', { permissions: H.EMPLOYEE });
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: '2099-04' } }, { upsert: true });
  await rejects(longer(ann, MON_APR, addDays(MON_APR, 2), APR), 400, 'BANK_EXCEEDED');
});

// ---- D5: routing ------------------------------------------------------------------------------------------------

test('routing: 1-2 chargeable days regular, 3 must be longer; Sat-Mon is 2, Fri-Mon is 3; longer needs its fields', async () => {
  const base = addDays(MON_JUN, 7);
  const sat = addDays(base, -2);
  const fri = addDays(base, -3);
  assert.equal(weekdayOf(sat), 6);
  await apply(ann, sat, base, JUN); // Saturday, (Sunday off), Monday = 2 days
  await rejects(apply(ann, fri, base, JUN), 400, 'USE_LONGER_LEAVE'); // Friday, Saturday, Monday = 3 days
  await rejects(apply(ann, addDays(MON_JUN, 15), addDays(MON_JUN, 17), JUN), 400, 'USE_LONGER_LEAVE');
  await rejects(apply(ann, addDays(MON_JUN, 14), addDays(MON_JUN, 14), JUN, { category: undefined }), 400, 'CATEGORY_REQUIRED');
  await rejects(longer(ann, addDays(MON_JUN, 14), addDays(MON_JUN, 14), JUN, { reasonCategory: undefined }), 400, 'REASON_CATEGORY_REQUIRED');
  const one = await longer(ann, addDays(MON_JUN, 14), addDays(MON_JUN, 14), JUN); // a longer leave of 1 day is still accepted
  assert.equal(one.days, 1);
});

test('preview reports bank, routing and documentation, and offers the longer flow', async () => {
  const p = await leaves.preview({ user: ann, leaveType: 'monthly_paid', startKey: MON_MAY, endKey: addDays(MON_MAY, 3), now: MAY });
  assert.equal(p.ok, false);
  assert.ok(p.errors.some((e) => e.code === 'USE_LONGER_LEAVE'));
  assert.equal(p.routing.chargeableDays, 4);
  assert.equal(p.routing.requiredType, 'longer');
  const q = await leaves.preview({ user: ann, leaveType: 'longer', startKey: MON_MAY, endKey: addDays(MON_MAY, 3), reasonCategory: 'personal_planned', now: MAY });
  assert.equal(q.ok, true);
  assert.equal(q.bank.active, true);
  assert.equal(q.bank.available, 4);
  assert.equal(q.bank.availableAfter, 0);
  assert.equal(q.bank.projection[0].requested, 4);
  assert.equal(q.documentation.required, false);
});

// ---- lifecycle --------------------------------------------------------------------------------------------------

test('reject, cancel, expire and soft-delete each give the days back exactly once; approving does not charge twice', async () => {
  const dayA = MON_APR;
  const two = addDays(dayA, 1);
  assert.equal((await balance(ann, APR)).remaining, 2);

  let l = await apply(ann, dayA, two, APR);
  assert.equal((await balance(ann, APR)).remaining, 0);
  await leaves.decide({ id: l._id, actor: boss, status: 'Rejected', comment: 'Not now, sorry', now: APR });
  assert.equal((await balance(ann, APR)).remaining, 2);

  l = await apply(ann, dayA, two, APR);
  await leaves.cancelOwn({ id: l._id, actor: ann, now: APR });
  assert.equal((await balance(ann, APR)).remaining, 2);

  l = await apply(ann, dayA, two, APR);
  await leaves.softDelete({ id: l._id, actor: boss, reason: 'Entered by mistake', now: APR });
  assert.equal((await balance(ann, APR)).remaining, 2);

  l = await apply(ann, dayA, two, APR);
  const expired = await leaves.expirePending({ now: new Date(APR.getTime() + 100 * 3600 * 1000) });
  assert.equal(expired.length, 1);
  assert.equal((await balance(ann, APR)).remaining, 2);

  const later = addDays(dayA, 7);
  l = await apply(ann, later, later, APR);
  await leaves.decide({ id: l._id, actor: boss, status: 'Approved', now: APR });
  const b = await balance(ann, APR);
  assert.equal(b.remaining, 1);
  assert.equal(b.usedApproved, 1);
  assert.equal(b.reserved, 0);
  await leaves.cancelOwn({ id: l._id, actor: ann, now: APR }); // approved, before it starts: released again
  assert.equal((await balance(ann, APR)).remaining, 2);
});

test('approval re-checks the bank under the lock (an adjustment since submission), and a legacy longer leave stays free', async () => {
  const l = await apply(ann, MON_APR, addDays(MON_APR, 1), APR);
  await LeaveLedger.create({ user: ann._id, kind: 'adjustment', month: '2099-04', days: -1, key: 'adjustment:test:1', reason: 'simulated correction', createdBy: boss._id });
  await rejects(leaves.decide({ id: l._id, actor: boss, status: 'Approved', now: APR }), 400, 'BANK_EXCEEDED');
  await leaves.decide({ id: l._id, actor: boss, status: 'Rejected', comment: 'Balance changed', now: APR });

  const old = await Leave.create({
    user: ann._id, leaveType: 'longer', startDate: new Date(`${MON_MAY}T00:00:00Z`), endDate: new Date(`${addDays(MON_MAY, 20)}T00:00:00Z`),
    days: 18, reason: 'Legacy longer leave written before the bank existed', status: 'Pending'
  });
  await leaves.decide({ id: old._id, actor: boss, status: 'Approved', now: APR });
  assert.equal((await balance(ann, MAY)).remaining, 3); // April closes at 2 - 1 = 1, May adds 2; the legacy longer leave costs nothing
});

test('concurrent submits cannot overdraw: of eight one-day requests in a 2-day month exactly two win', async () => {
  const days = Array.from({ length: 8 }, (_, i) => addDays(MON_APR, i + (i >= 6 ? 1 : 0))); // skips the Sunday
  const results = await Promise.allSettled(days.map((d) => apply(ann, d, d, APR)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.errorCode === 'BANK_EXCEEDED'));
  assert.equal((await balance(ann, APR)).remaining, 0);
});

// ---- adjustments and statement ----------------------------------------------------------------------------------

test('adjustments: superadmin only, reason required, repeatable safely, negative ones cannot break booked months', async () => {
  const month = monthKeyOf(todayKey());
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: month } });
  const body = (over = {}) => ({ userId: String(ann._id), days: 3, reason: 'Carried over from the old system', requestId: 'req-00000001', ...over });

  assert.equal((await app.api('POST', '/leaves/bank/adjustments', ann, body())).status, 403);
  assert.equal((await app.api('POST', '/leaves/bank/adjustments', boss, body({ reason: 'x' }))).status, 400);
  assert.equal((await app.api('POST', '/leaves/bank/adjustments', boss, body({ days: 0 }))).status, 400);

  const first = await app.api('POST', '/leaves/bank/adjustments', boss, body());
  assert.equal(first.status, 201);
  const again = await app.api('POST', '/leaves/bank/adjustments', boss, body());
  assert.equal(again.status, 200);
  assert.equal(await LeaveLedger.countDocuments({ user: ann._id, kind: 'adjustment' }), 1);
  const b = await app.api('GET', '/leaves/balance', ann);
  assert.equal(b.body.data.remaining, 5); // 2 credit + 3 adjustment
  assert.equal(b.body.data.bankActive, true);

  const tooMuch = await app.api('POST', '/leaves/bank/adjustments', boss, body({ days: -6, requestId: 'req-00000002', reason: 'Correcting too much' }));
  assert.equal(tooMuch.status, 400); // would take the balance below zero
  assert.equal((await app.api('POST', '/leaves/bank/adjustments', boss, body({ days: -5, requestId: 'req-00000003', reason: 'Correcting exactly' }))).status, 201);
  assert.equal((await app.api('GET', '/leaves/balance', ann)).body.data.remaining, 0);
  const st = await app.api('GET', '/leaves/bank/statement', ann);
  assert.equal(st.status, 200);
  assert.equal(st.body.data.credits.length, 3);
  assert.ok(!JSON.stringify(st.body).includes('key'));
});

// ---- reconciliation ---------------------------------------------------------------------------------------------

test('reconciliation is superadmin-only, read-only and flags what it cannot trust', async () => {
  const current = monthKeyOf(todayKey());
  await LeavePolicy.deleteMany({});
  await H.legacyLeave(ann, `${current}-01`, `${current}-01`, { days: 5 }); // legacy row: no month split, 5 days in one month
  await Leave.collection.insertOne({ user: ann._id, leaveType: 'longer', startDate: new Date('2099-07-01T00:00:00Z'), endDate: new Date('2099-07-03T00:00:00Z'), days: 3, reason: 'legacy longer', status: 'Pending', isActive: true });

  assert.equal((await app.api('GET', `/leaves/bank/reconciliation?startMonth=${current}`, ann)).status, 403);
  assert.equal((await app.api('GET', '/leaves/bank/reconciliation', boss)).status, 400);
  const before = { ledger: await LeaveLedger.countDocuments({}), leaves: await Leave.countDocuments({}) };
  const res = await app.api('GET', `/leaves/bank/reconciliation?startMonth=${current}`, boss);
  assert.equal(res.status, 200);
  const row = res.body.data.users.find((u) => String(u.userId) === String(ann._id));
  assert.equal(row.debited, 5);
  assert.equal(row.balance, -3); // 2 credited, 5 taken
  assert.ok(row.flags.includes('NEGATIVE_BALANCE'));
  assert.ok(row.flags.includes('LEGACY_ROWS_WITHOUT_MONTH_SPLIT'));
  assert.ok(row.flags.includes('LONGER_LEAVE_NOT_CHARGED'));
  assert.deepEqual({ ledger: await LeaveLedger.countDocuments({}), leaves: await Leave.countDocuments({}) }, before);
  assert.equal((await app.api('GET', `/leaves/bank/reconciliation?startMonth=${addDays(`${current}-01`, 70).slice(0, 7)}`, boss)).status, 400); // future start

  const earlier = bank.addMonths(current, -1);
  const flagged = (await app.api('GET', `/leaves/bank/reconciliation?startMonth=${earlier}`, boss)).body.data.users.find((u) => String(u.userId) === String(ann._id));
  assert.ok(flagged.flags.includes('CREATED_AFTER_START'));
});

test('the pure timeline: credits only count from their own month and the available figure is the lowest point ahead', () => {
  const months = bank.buildTimeline({ start: '2099-04', through: '2099-06', current: '2099-04', rate: 2, extraDebits: [{ month: '2099-06', days: 6 }] });
  assert.deepEqual(months.map((m) => m.closing), [2, 4, 0]);
  assert.equal(bank.availableFrom(months, '2099-04'), 0);
  assert.equal(bank.firstShortfall(bank.buildTimeline({ start: '2099-04', through: '2099-06', current: '2099-04', rate: 2, extraDebits: [{ month: '2099-04', days: 3 }] }), '2099-04').month, '2099-04');
});

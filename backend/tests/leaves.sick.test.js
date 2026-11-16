// Paid sick leave (2 days a month, resets every month, no carry-over) and unpaid leave, from the category rules start month on.
// Also: the policy gate, legacy rows, the cutover reconciliation (read-only) and the HTTP surface. In-memory MongoDB; "now" is
// injected so the real clock never matters. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./leavesHttp');

const Leave = require('../models/Leave');
const LeaveLedger = require('../models/LeaveLedger');
const LeavePolicy = require('../models/LeavePolicy');
const LeaveNotification = require('../models/LeaveNotification');
const User = require('../models/User');
const leaves = require('../services/leaves');
const bank = require('../services/leaveBank');
const { workingDaySplit } = require('../utils/leaveDays');
const { todayKey, monthKeyOf } = require('../utils/istDate');

let app;
let ann;
let bob;
let boss;
const at = (key) => new Date(`${key}T06:00:00Z`);
const APR = at('2099-04-01');
const MAY = at('2099-05-01');
const JUN = at('2099-06-01');
const MON_APR = H.firstMonday('2099-04');
const MON_MAY = H.firstMonday('2099-05');
const day = (monday, n) => H.addDays(monday, n);

before(async () => { app = await H.start(); H.mockMail(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.settle();
  await H.reset();
  ann = await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE });
  bob = await H.mkUser('bob@x.com', { permissions: H.EMPLOYEE });
  boss = await H.mkUser('boss@x.com', { role: 'superadmin' });
  await setPolicy({ bankStartMonth: '2099-01', categoryRulesStartMonth: '2099-04' });
});

// written straight to the policy document, like the bank tests: the 2099 months are "in the future" for the real clock
const setPolicy = (fields) => LeavePolicy.updateOne({ _id: 'leave' }, { $set: fields }, { upsert: true });
const rejects = (promise, status, code) => assert.rejects(promise, (e) => { assert.equal(e.statusCode, status); if (code) assert.equal(e.errorCode, code); return true; });
const apply = (user, startKey, endKey, now, over = {}) => leaves.createLeave({
  user, leaveType: 'monthly_paid', category: 'sick', startKey, endKey: endKey || startKey, reason: 'Down with a fever', now, ...over
});
const longer = (user, startKey, endKey, now, over = {}) => apply(user, startKey, endKey, now, {
  leaveType: 'longer', reasonCategory: 'personal_planned', reason: 'A planned absence that has been arranged for some time', ...over
});
const balance = (user, now, month) => leaves.getBalance({ userId: user._id, month, now });
const sickRows = (user) => LeaveLedger.find({ user: user._id, category: 'sick', kind: 'accrual' }).sort({ month: 1 }).lean();
const approve = (leave, now = APR) => leaves.decide({ id: leave._id, actor: boss, status: 'Approved', comment: 'ok', now });

// ---- A. paid sick leave -----------------------------------------------------------------------------------------

test('each month credits 2 paid sick days and unused days do not carry: April unused, May still has 2, not 4', async () => {
  assert.equal((await balance(ann, APR)).remaining, 2);
  const may = await balance(ann, MAY);
  assert.equal(may.remaining, 2);
  assert.equal(may.sick.monthlyDays, 2);
  assert.equal(may.carriedForward, 0);
  assert.equal(may.sick.resetsOn, '2099-06-01');
});

test('a person who skips the CRM for months gets the right credit for each month, once', async () => {
  await balance(ann, JUN); // first read ever, in June
  const rows = await sickRows(ann);
  assert.deepEqual(rows.map((r) => [r.month, r.days, r.key]), [
    ['2099-04', 2, `accrual:${ann._id}:sick:2099-04`], ['2099-05', 2, `accrual:${ann._id}:sick:2099-05`], ['2099-06', 2, `accrual:${ann._id}:sick:2099-06`]
  ]);
});

test('repeated and 20-way parallel reads never duplicate credits', async () => {
  await Promise.all(Array.from({ length: 20 }, () => balance(ann, JUN)));
  await balance(ann, JUN);
  await balance(ann, JUN);
  assert.equal((await sickRows(ann)).length, 3);
  assert.equal(await LeaveLedger.countDocuments({ user: ann._id, kind: 'accrual', category: { $exists: false } }), 0); // no legacy rows from the cutover on
});

test('Pending reserves, Approved uses, and Rejected / Cancelled / Expired / deleted give the day back once, in that month only', async () => {
  const a = await apply(ann, MON_APR, MON_APR, APR);
  assert.equal((await balance(ann, APR)).remaining, 1);
  await approve(a);
  const afterApprove = await balance(ann, APR);
  assert.deepEqual([afterApprove.usedApproved, afterApprove.reserved, afterApprove.remaining], [1, 0, 1]); // reserved -> used, not deducted twice

  const give = async (label, make, expected = 1) => {
    const r = await apply(ann, day(MON_APR, 1), day(MON_APR, 1), APR);
    assert.equal((await balance(ann, APR)).remaining, 0, `${label}: reserved`);
    await make(r);
    assert.equal((await balance(ann, APR)).remaining, expected, `${label}: released`);
  };
  await give('rejected', (r) => leaves.decide({ id: r._id, actor: boss, status: 'Rejected', comment: 'Busy week', now: APR }));
  await give('cancelled', (r) => leaves.cancelOwn({ id: r._id, actor: ann, now: APR }));
  await give('expired', async (r) => { await Leave.updateOne({ _id: r._id }, { $set: { createdAt: new Date('2099-03-01T00:00:00Z') } }); await leaves.expirePending({ now: at('2099-04-10') }); });
  await give('deleted', (r) => leaves.softDelete({ id: r._id, actor: boss, reason: 'Entered by mistake', now: APR }));
  assert.equal((await balance(ann, MAY)).remaining, 2); // May untouched by any of it
});

test('using the full 2 leaves 0 and a third day is refused with the "apply as unpaid" message', async () => {
  await apply(ann, MON_APR, MON_APR, APR);
  await apply(ann, day(MON_APR, 1), day(MON_APR, 1), APR);
  assert.equal((await balance(ann, APR)).remaining, 0);
  await rejects(apply(ann, day(MON_APR, 2), day(MON_APR, 2), APR), 400, 'SICK_EXCEEDED');
  await assert.rejects(apply(ann, day(MON_APR, 2), day(MON_APR, 2), APR), /no paid sick days left in April 2099\. Apply for the remaining days as unpaid leave/);
});

test('a refusal names the days left when some remain', async () => {
  await apply(ann, MON_APR, MON_APR, APR);
  await assert.rejects(apply(ann, day(MON_APR, 1), day(MON_APR, 2), APR), /You have 1 day of paid sick leave left in April 2099\. Apply for the remaining days as unpaid leave/);
});

test('a joiner mid-month gets that month\'s whole credit (the existing rule); nothing is credited before they joined', async () => {
  await User.collection.updateOne({ _id: ann._id }, { $set: { createdAt: new Date('2099-04-20T00:00:00Z') } });
  assert.equal((await balance(ann, APR)).remaining, 2);
  await User.collection.updateOne({ _id: bob._id }, { $set: { createdAt: new Date('2099-06-02T00:00:00Z') } });
  await rejects(apply(bob, MON_APR, MON_APR, APR), 400, 'SICK_EXCEEDED'); // April is before bob joined: no credit to spend
});

test('an adjustment affects its own month only, needs category sick, and cannot go below zero', async () => {
  const adjust = (over) => leaves.addAdjustment({ actor: boss, userId: ann._id, days: 1, month: '2099-04', category: 'sick', reason: 'Hospital stay', requestId: `req-${Math.random().toString(36).slice(2, 12)}`, now: MAY, ...over });
  await adjust({});
  assert.equal((await balance(ann, MAY, '2099-04')).remaining, 3);
  assert.equal((await balance(ann, MAY, '2099-05')).remaining, 2);
  await rejects(adjust({ category: undefined }), 400, 'CATEGORY_REQUIRED');
  await rejects(adjust({ month: '2099-03' }), 400, 'INVALID_MONTH'); // before the cutover
  await rejects(adjust({ days: -4 }), 400, 'SICK_EXCEEDED');
  const same = adjust({ requestId: 'same-request-1' });
  const first = await same;
  const second = await adjust({ requestId: 'same-request-1' });
  assert.equal(second.duplicate, true);
  assert.equal(String(first.entry._id), String(second.entry._id));
});

// ---- B. unpaid leave --------------------------------------------------------------------------------------------

test('unpaid leave never touches the sick balance and has no cap; approve, reject and cancel leave sick unchanged', async () => {
  const made = [];
  for (let i = 0; i < 5; i += 1) made.push(await apply(ann, day(MON_APR, i), day(MON_APR, i), APR, { category: 'unpaid' }));
  assert.equal((await balance(ann, APR)).remaining, 2);
  await approve(made[0]);
  await leaves.decide({ id: made[1]._id, actor: boss, status: 'Rejected', comment: 'Not this week', now: APR });
  await leaves.cancelOwn({ id: made[2]._id, actor: ann, now: APR });
  const b = await balance(ann, APR);
  assert.deepEqual([b.usedApproved, b.reserved, b.remaining], [0, 0, 2]);
  const preview = await leaves.preview({ user: ann, leaveType: 'monthly_paid', category: 'unpaid', startKey: day(MON_APR, 5), endKey: day(MON_APR, 5), now: APR });
  assert.equal(preview.ok, true);
  assert.equal(preview.unpaid.noBalanceUsed, true);
  assert.equal(preview.unpaid.message, 'No balance is used; this leave is unpaid.');
});

test('"paid" is refused on new applications once the rules are on; "unpaid" is refused before they are', async () => {
  await rejects(apply(ann, MON_APR, MON_APR, APR, { category: 'paid' }), 400, 'CATEGORY_NOT_ALLOWED');
  await rejects(apply(ann, MON_APR, MON_APR, APR, { category: undefined }), 400, 'CATEGORY_REQUIRED');
  const preview = await leaves.preview({ user: ann, leaveType: 'monthly_paid', category: 'paid', startKey: MON_APR, endKey: MON_APR, now: APR });
  assert.equal(preview.errors[0].code, 'CATEGORY_NOT_ALLOWED');
  await LeavePolicy.updateOne({ _id: 'leave' }, { $unset: { categoryRulesStartMonth: 1 } });
  await rejects(apply(ann, MON_APR, MON_APR, APR, { category: 'unpaid' }), 400, 'CATEGORY_NOT_ALLOWED');
  assert.ok(await apply(ann, MON_APR, MON_APR, APR, { category: 'paid' })); // legacy behaviour unchanged with the gate off
});

// ---- C. independence and concurrency ----------------------------------------------------------------------------

test('two simultaneous sick requests cannot both take the last day', async () => {
  await apply(ann, MON_APR, MON_APR, APR);
  const results = await Promise.allSettled([1, 2, 3, 4].map((i) => apply(ann, day(MON_APR, i), day(MON_APR, i), APR)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await balance(ann, APR)).remaining, 0);
});

test('approval does not deduct twice, and a month with no days left does not borrow from another month', async () => {
  const a = await apply(ann, MON_APR, day(MON_APR, 1), APR); // 2 days, all of April
  await approve(a);
  assert.equal((await balance(ann, APR)).usedApproved, 2);
  await rejects(apply(ann, day(MON_APR, 2), day(MON_APR, 2), APR), 400, 'SICK_EXCEEDED');
  assert.ok(await apply(ann, MON_MAY, MON_MAY, APR)); // May has its own 2 days
});

test('a longer sick leave across two months is split per month and each month is checked on its own', async () => {
  const split = workingDaySplit('2099-04-29', '2099-05-02');
  assert.deepEqual(split.monthDays.map((m) => m.month), ['2099-04', '2099-05']);
  await apply(ann, MON_APR, day(MON_APR, 1), APR); // April is now full
  await assert.rejects(longer(ann, '2099-04-29', '2099-05-02', APR), /April 2099/);
  await Leave.updateMany({}, { $set: { status: 'Cancelled' } });
  const ok = await longer(ann, '2099-04-29', '2099-05-02', APR);
  assert.deepEqual(ok.monthDays.map((m) => [m.month, m.days]), split.monthDays.map((m) => [m.month, m.days]));
  assert.equal(ok.chargedToBank, false); // charged through the sick balance, not the legacy bank
  assert.equal((await balance(ann, MAY)).reserved, split.monthDays[1].days);
});

// ---- E. history, legacy rows, the gate and the reconciliation ----------------------------------------------------

test('older rows are never given a category; a Pending row that straddles the cutover is checked by both rule sets', async () => {
  // legacy bank credits for Jan-Mar, then a Pending legacy row for the last day of March and the first of April
  await balance(ann, at('2099-03-10'), '2099-03');
  const row = (await H.legacyLeave(ann, '2099-03-31', '2099-04-01', { days: 2, status: 'Pending', category: 'paid', monthDays: [{ month: '2099-03', days: 1 }, { month: '2099-04', days: 1 }] })).insertedId;

  const sick = await balance(ann, APR, '2099-04');
  assert.equal(sick.remaining, 2); // the April day of a paid-labelled row is not charged to sick
  const timeline = await bank.getBankTimeline({ userId: ann._id, policy: await leaves.getPolicy(), now: APR });
  assert.ok(timeline.months.every((m) => m.month < '2099-04')); // the legacy bank ends before the cutover
  assert.equal(timeline.months.find((m) => m.month === '2099-03').reserved, 1); // ...and still charges the March day

  await leaves.decide({ id: row, actor: boss, status: 'Approved', comment: 'ok', now: at('2099-03-31') });
  const stored = await Leave.collection.findOne({ _id: row });
  assert.equal(stored.category, 'paid'); // untouched
  const legacyNoLabel = (await H.legacyLeave(bob, '2099-01-05', '2099-01-05')).insertedId;
  await bank.statement({ userId: bob._id, policy: await leaves.getPolicy(), now: APR });
  await leaves.bankReconciliation({ cutoverMonth: '2099-04', now: APR });
  assert.equal('category' in (await Leave.collection.findOne({ _id: legacyNoLabel })), false); // never backfilled
});

test('the cutover reconciliation flags lapsing balances and old rows, and writes nothing', async () => {
  await LeavePolicy.updateOne({ _id: 'leave' }, { $unset: { categoryRulesStartMonth: 1 } });
  await balance(ann, at('2099-03-10'), '2099-03'); // legacy credits Jan, Feb, Mar (2 each)
  await H.legacyLeave(ann, '2099-02-02', '2099-02-02', { days: 1, category: 'sick' });
  await H.legacyLeave(ann, '2099-04-06', '2099-04-06', { days: 1, status: 'Pending', category: 'paid', monthDays: [{ month: '2099-04', days: 1 }] });
  await H.legacyLeave(ann, '2099-04-07', '2099-04-07', { days: 1, status: 'Pending', monthDays: [{ month: '2099-04', days: 1 }] });
  await H.legacyLeave(ann, '2099-04-08', '2099-04-08', { days: 1, status: 'Pending', category: 'sick', monthDays: [{ month: '2099-04', days: 1 }] });
  await H.legacyLeave(bob, '2099-03-31', '2099-04-01', { days: 2, status: 'Approved', category: 'sick', monthDays: [{ month: '2099-03', days: 1 }, { month: '2099-04', days: 1 }] });
  await setPolicy({ categoryRulesStartMonth: undefined });

  const counts = async () => ({ ledger: await LeaveLedger.countDocuments({}), leaves: await Leave.countDocuments({}), policy: JSON.stringify(await LeavePolicy.findById('leave').lean()) });
  const before = await counts();
  const out = await leaves.bankReconciliation({ cutoverMonth: '2099-04', now: APR });
  assert.deepEqual(await counts(), before);
  assert.equal(out.cutoverMonth, '2099-04');
  const mine = out.users.find((u) => String(u.userId) === String(ann._id));
  assert.equal(mine.categoryRules.legacyBalanceAtCutover, 5); // 3 months x 2, minus the one day in February
  assert.deepEqual(mine.categoryRules.rowsFromCutover, { sick: 1, unpaid: 0, paid: 1, unlabelled: 1 });
  assert.ok(mine.flags.includes('LEGACY_BALANCE_LAPSES') && mine.flags.includes('PAID_OR_UNLABELLED_ROWS_AFTER_CUTOVER'));
  const bobs = out.users.find((u) => String(u.userId) === String(bob._id));
  assert.ok(bobs.categoryRules.flags.includes('SPANS_CUTOVER'));
  assert.ok(out.lapsing >= 1);
});

test('the policy gate: it needs the bank, cannot be in the future or before the bank, and is fixed once paid sick leave is credited', async () => {
  await LeavePolicy.deleteMany({});
  const set = (patch, now = at('2099-06-10')) => leaves.setPolicy(patch, boss, now);
  await rejects(set({ categoryRulesStartMonth: '2099-04' }), 409, 'BANK_NOT_ACTIVE');
  await set({ bankStartMonth: '2099-02' });
  await rejects(set({ categoryRulesStartMonth: '2099-07' }), 400, 'CATEGORY_START_IN_FUTURE');
  await rejects(set({ categoryRulesStartMonth: '2099-01' }), 400, 'CATEGORY_START_BEFORE_BANK');
  await rejects(set({ sickMonthlyDays: 40 }), 400);
  const saved = await set({ categoryRulesStartMonth: '2099-04', sickMonthlyDays: 3 });
  assert.deepEqual([saved.policy.categoryRulesStartMonth, saved.policy.sickMonthlyDays], ['2099-04', 3]);
  assert.equal((await balance(ann, APR)).sick.monthlyDays, 3); // the configured days are used (and frozen in the credit row)
  await rejects(set({ categoryRulesStartMonth: '2099-05' }), 409, 'CATEGORY_START_LOCKED');
  assert.equal((await leaves.getPolicy()).categoryRulesStartMonth, '2099-04');
});

test('with the gate off nothing about the balance changes, and the response has no sick keys', async () => {
  await LeavePolicy.updateOne({ _id: 'leave' }, { $unset: { categoryRulesStartMonth: 1 } });
  const b = await balance(ann, APR);
  assert.equal(b.sick, undefined);
  assert.equal(b.bankActive, true);
  assert.equal((await leaves.preview({ user: ann, leaveType: 'monthly_paid', category: 'paid', startKey: MON_APR, endKey: MON_APR, now: APR })).sick, undefined);
});

// ---- F. HTTP: validation, permissions, history and emails -------------------------------------------------------

const here = monthKeyOf(todayKey());
const FUTURE = H.firstMonday('2099-08');

test('over HTTP: unpaid and sick apply, a bad category and bad policy input are refused, history and emails still work', async () => {
  await LeavePolicy.deleteMany({});
  await setPolicy({ bankStartMonth: here, categoryRulesStartMonth: here });
  const post = (over) => app.api('POST', '/leaves', ann, { leaveType: 'monthly_paid', startDate: FUTURE, endDate: FUTURE, reason: 'Down with a fever', ...over });
  assert.equal((await post({ category: 'banana' })).status, 400);
  assert.equal((await post({ category: 'paid' })).status, 400);
  const made = await post({ category: 'sick' });
  assert.equal(made.status, 201);
  assert.equal(made.body.data.category, 'sick');
  assert.equal(made.body.data.history[0].action, 'submitted');
  const unpaid = await post({ category: 'unpaid', startDate: H.addDays(FUTURE, 1), endDate: H.addDays(FUTURE, 1) });
  assert.equal(unpaid.status, 201);
  await H.settle();
  assert.ok(await LeaveNotification.countDocuments({ leave: made.body.data._id }) >= 1);

  const preview = await app.api('POST', '/leaves/preview', ann, { leaveType: 'monthly_paid', category: 'sick', startDate: H.addDays(FUTURE, 2), endDate: H.addDays(FUTURE, 2) });
  assert.equal(preview.status, 200);
  assert.ok(preview.body.data.sick);
  assert.equal(preview.body.data.warnings[0].code, 'BEYOND_HOLIDAY_CALENDAR'); // 2099 is past the holiday calendar: a warning, not an error

  assert.equal((await app.api('PUT', '/leaves/policy', boss, { sickMonthlyDays: 99 })).status, 400);
  assert.equal((await app.api('PUT', '/leaves/policy', ann, { sickMonthlyDays: 2 })).status, 403);
  assert.equal((await app.api('GET', '/leaves/bank/reconciliation', boss)).status, 400); // needs a start or cutover month
  assert.equal((await app.api('GET', `/leaves/bank/reconciliation?cutoverMonth=${here}`, ann)).status, 403);
  assert.equal((await app.api('GET', `/leaves/bank/reconciliation?cutoverMonth=${here}`, boss)).status, 200);
  const adj = { userId: String(ann._id), days: 1, reason: 'Hospital stay', requestId: 'http-adjust-1' };
  assert.equal((await app.api('POST', '/leaves/bank/adjustments', boss, adj)).status, 400); // needs category sick now
  assert.equal((await app.api('POST', '/leaves/bank/adjustments', boss, { ...adj, category: 'sick' })).status, 201);
});

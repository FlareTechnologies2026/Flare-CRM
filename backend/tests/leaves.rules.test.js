// Leaves: date rules in IST, the regular-leave allowance (Pending + Approved), overlaps, expiry, and legacy rows.
// In-memory MongoDB; nothing is emailed. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./leavesHttp');

const Leave = require('../models/Leave');
const leaves = require('../services/leaves');
const { workingDaySplit } = require('../utils/leaveDays');
const { weekdayOf, addDays, daysBetween } = require('../utils/istDate');
const { personWork } = require('../services/analytics/work');

let app;
let ann;
let boss;
const NOW = new Date('2099-02-15T06:00:00Z');
const MON = H.firstMonday('2099-03'); // Monday; +5 is Saturday, +6 is Sunday
const day = (n) => addDays(MON, n);

before(async () => { app = await H.start(); H.mockMail(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.reset();
  ann = await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE });
  boss = await H.mkUser('boss@x.com', { role: 'superadmin' });
});

const apply = (user, over = {}) => leaves.createLeave({ user, leaveType: 'monthly_paid', startKey: day(0), endKey: day(0), reason: 'Family event', now: NOW, ...over });
const rejects = (promise, status, code) => assert.rejects(promise, (e) => { assert.equal(e.statusCode, status); if (code) assert.equal(e.errorCode, code); return true; });

// ---- dates ------------------------------------------------------------------------------------------------------

test('Sundays are off and Saturdays work; the split is per IST month, across a year end and a leap day', () => {
  assert.equal(workingDaySplit(day(0), day(6)).days, 6);
  assert.equal(workingDaySplit(day(6), day(6)).days, 0);
  assert.deepEqual(workingDaySplit('2098-12-30', '2099-01-02').monthDays.map((m) => m.month), ['2098-12', '2099-01']);
  const leap = workingDaySplit('2096-02-28', '2096-03-01'); // 2096 is a leap year: 28, 29 Feb, 1 Mar
  const expected = [0, 1, 2].filter((i) => weekdayOf(addDays('2096-02-28', i)) !== 0).length;
  assert.equal(leap.days, expected);
  assert.equal(daysBetween('2096-02-28', '2096-03-01'), 2);
});

test('"today" and "the past" are IST: 20:00 UTC is already the next day in India', () => {
  const lateEvening = new Date(`${addDays(MON, -1)}T20:00:00Z`); // 01:30 IST on MON
  const yesterdayInIst = leaves.checkRange({ leaveType: 'monthly_paid', startKey: addDays(MON, -1), endKey: MON, now: lateEvening });
  assert.ok(yesterdayInIst.errors.some((e) => e.code === 'START_IN_PAST'));
  const sameDay = leaves.checkRange({ leaveType: 'monthly_paid', startKey: MON, endKey: MON, now: lateEvening });
  assert.deepEqual(sameDay.errors, []);
});

test('invalid ranges are refused with a plain message', () => {
  const codes = (over) => leaves.checkRange({ leaveType: 'monthly_paid', startKey: day(1), endKey: day(1), now: NOW, ...over }).errors.map((e) => e.code);
  assert.deepEqual(codes({ endKey: day(0) }), ['END_BEFORE_START']);
  assert.deepEqual(codes({ startKey: day(6), endKey: day(6) }), ['NO_WORKING_DAY']);
  assert.deepEqual(codes({ startKey: day(0), endKey: addDays(day(0), 31) }), ['RANGE_TOO_LONG']);
  assert.deepEqual(codes({ leaveType: 'longer', startKey: day(0), endKey: addDays(day(0), 31) }), []);
});

// ---- allowance --------------------------------------------------------------------------------------------------

test('regular leave: Pending counts, exactly at the limit is allowed, over it is refused with a clear message', async () => {
  await apply(ann, { startKey: day(0), endKey: day(0) });
  await apply(ann, { startKey: day(2), endKey: day(2) }); // 2 of 2 reserved while both are Pending
  await rejects(apply(ann, { startKey: day(3), endKey: day(3) }), 400, 'ALLOWANCE_EXCEEDED');
  const balance = await leaves.getBalance({ userId: ann._id, month: '2099-03' });
  assert.deepEqual([balance.allowance, balance.usedApproved, balance.reserved, balance.remaining], [2, 0, 2, 0]);
  await assert.rejects(apply(ann, { startKey: day(3), endKey: day(3) }), /2 days a month.*0 left.*0 approved, 2 waiting/);
});

test('rejected, cancelled and expired leave release their days; longer leave never uses the allowance', async () => {
  const a = await apply(ann, { startKey: day(0), endKey: day(1) });
  await rejects(apply(ann, { startKey: day(2), endKey: day(2) }), 400, 'ALLOWANCE_EXCEEDED');
  await leaves.decide({ id: a._id, actor: boss, status: 'Rejected', comment: 'Busy week', now: NOW });
  const b = await apply(ann, { startKey: day(0), endKey: day(1) });
  await leaves.cancelOwn({ id: b._id, actor: ann, now: NOW });
  const c = await apply(ann, { startKey: day(0), endKey: day(1) });
  await Leave.updateOne({ _id: c._id }, { $set: { createdAt: new Date('2099-01-01T00:00:00Z') } });
  await leaves.expirePending({ now: NOW });
  assert.equal((await leaves.getBalance({ userId: ann._id, month: '2099-03' })).remaining, 2);
  await leaves.createLeave({ user: ann, leaveType: 'longer', startKey: day(7), endKey: day(30), reason: 'A long planned break for family reasons', now: NOW });
  assert.equal((await leaves.getBalance({ userId: ann._id, month: '2099-03' })).reserved, 0);
});

test('the allowance is configurable and the change takes effect', async () => {
  await leaves.setPolicy({ regularAllowanceDays: 3 }, boss);
  await apply(ann, { startKey: day(0), endKey: day(2) }); // 3 days allowed now
  assert.equal((await leaves.getPolicy()).regularAllowanceDays, 3);
  await leaves.setPolicy({ regularAllowanceDays: 1 }, boss);
  await rejects(apply(ann, { startKey: day(3), endKey: day(3) }), 400, 'ALLOWANCE_EXCEEDED');
});

test('a range that crosses a month is split by working day; legacy rows count wholly in their start month', async () => {
  await leaves.setPolicy({ regularAllowanceDays: 4 }, boss);
  const split = workingDaySplit('2099-03-30', '2099-04-02'); // two days in March, two in April, minus any Sunday
  assert.deepEqual(split.monthDays.map((m) => m.month), ['2099-03', '2099-04']);
  const row = await apply(ann, { startKey: '2099-03-30', endKey: '2099-04-02' });
  assert.deepEqual(row.monthDays.map((m) => [m.month, m.days]), split.monthDays.map((m) => [m.month, m.days]));
  assert.equal((await leaves.getBalance({ userId: ann._id, month: '2099-04' })).reserved, split.monthDays[1].days);

  await H.legacyLeave(ann, '2099-06-29', '2099-07-02', { days: 4 }); // legacy: all 4 days belong to June
  assert.equal((await leaves.getBalance({ userId: ann._id, month: '2099-06' })).usedApproved, 4);
  assert.equal((await leaves.getBalance({ userId: ann._id, month: '2099-07' })).usedApproved, 0);
});

// ---- overlaps ---------------------------------------------------------------------------------------------------

test('overlap: identical and partial ranges are refused (either type), adjacent days are fine, released leave does not block', async () => {
  const first = await apply(ann, { startKey: day(1), endKey: day(2) });
  const refused = (over) => rejects(leaves.createLeave({ user: ann, reason: 'A reason that is long enough to count', now: NOW, ...over }), 409, 'LEAVE_OVERLAP');
  await refused({ leaveType: 'monthly_paid', startKey: day(1), endKey: day(2) });
  await refused({ leaveType: 'monthly_paid', startKey: day(2), endKey: day(3) });
  await refused({ leaveType: 'longer', startKey: day(0), endKey: day(1) });
  await leaves.createLeave({ user: ann, leaveType: 'longer', startKey: day(3), endKey: day(4), reason: 'A reason that is long enough to count', now: NOW }); // adjacent
  await leaves.cancelOwn({ id: first._id, actor: ann, now: NOW });
  await apply(ann, { startKey: day(1), endKey: day(1) });
});

test('concurrent submissions cannot exceed the allowance', async () => {
  const results = await Promise.allSettled([0, 1, 2, 3, 4].map((i) => apply(ann, { startKey: day(i), endKey: day(i) })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
  assert.equal(await Leave.countDocuments({ user: ann._id }), 2);
});

test('preview is the one source for day counts and allowance impact, and writes nothing', async () => {
  const p = await leaves.preview({ user: ann, leaveType: 'monthly_paid', startKey: day(0), endKey: day(2), now: NOW });
  assert.equal(p.days, 3);
  assert.equal(p.ok, false);
  assert.equal(p.errors[0].code, 'ALLOWANCE_EXCEEDED');
  assert.equal(p.allowance[0].requested, 3);
  assert.equal(await Leave.countDocuments({}), 0);
});

// ---- expiry -----------------------------------------------------------------------------------------------------

test('expiry: regular leave after the policy window, anything whose start has passed, longer leave never by time; repeats change nothing', async () => {
  const old = new Date('2099-02-01T00:00:00Z');
  const regular = await apply(ann, { startKey: day(0), endKey: day(0) });
  const longer = await leaves.createLeave({ user: ann, leaveType: 'longer', startKey: day(7), endKey: day(20), reason: 'A long planned break for family reasons', now: NOW });
  await Leave.updateMany({}, { $set: { createdAt: old } });
  const late = new Date(`${day(3)}T06:00:00Z`);
  const first = await leaves.expirePending({ now: NOW }); // before any start date: only the regular one is old enough
  assert.deepEqual(first.map((l) => String(l._id)), [String(regular._id)]);
  assert.equal((await Leave.findById(longer._id)).status, 'Pending');
  assert.equal((await leaves.expirePending({ now: NOW })).length, 0);
  assert.equal((await leaves.expirePending({ now: late })).length, 0); // longer starts on day(7): not yet
  const after = await leaves.expirePending({ now: new Date(`${day(8)}T06:00:00Z`) });
  assert.deepEqual(after.map((l) => String(l._id)), [String(longer._id)]);
  assert.equal((await Leave.findById(regular._id)).history.at(-1).action, 'expired');
});

// ---- legacy rows ------------------------------------------------------------------------------------------------

test('legacy rows (no history, no monthDays, old statuses) read correctly through the API service and the analytics', async () => {
  const approved = (await H.legacyLeave(ann, day(0), day(1), { days: 2, reviewedBy: boss._id, reviewedAt: new Date('2099-02-10T00:00:00Z'), adminComments: 'ok' })).insertedId;
  await H.legacyLeave(ann, day(7), day(7), { status: 'Expired' });
  await H.legacyLeave(ann, day(8), day(8), { status: 'Rejected', reviewedBy: boss._id, reviewedAt: new Date('2099-02-11T00:00:00Z'), adminComments: 'no' });
  await H.legacyLeave(ann, day(9), day(9), { isActive: false });

  const list = await leaves.listLeaves({ viewer: ann, query: { page: 1, limit: 20 }, now: NOW });
  assert.equal(list.data.length, 3); // the soft-deleted one is excluded
  const one = list.data.find((l) => String(l._id) === String(approved));
  assert.deepEqual(one.history.map((h) => h.action), ['submitted', 'approved']);
  assert.equal(one.abilities.canCancel, true);
  assert.equal(list.data.find((l) => l.status === 'Expired').history.at(-1).action, 'expired');

  const period = { start: new Date(`${day(0)}T00:00:00Z`), end: new Date(`${day(30)}T00:00:00Z`) };
  const work = await personWork(ann._id, period, NOW);
  assert.deepEqual(work.leave.map((l) => l.days), [2]); // approved and active only, same shape as before
});

test('history is append-only and not client-writable: protected fields in a request are ignored', async () => {
  const made = await apply(ann);
  const res = await app.api('POST', '/leaves', ann, { leaveType: 'monthly_paid', startDate: day(3), endDate: day(3), reason: 'Personal errand', status: 'Approved', days: 99, user: String(boss._id), reviewedBy: String(boss._id), history: [{ action: 'approved' }], isActive: false });
  assert.equal(res.status, 201);
  const row = await Leave.findById(res.body.data._id);
  assert.deepEqual([row.status, row.days, String(row.user), row.isActive, row.history.length, row.reviewedBy], ['Pending', 1, String(ann._id), true, 1, undefined]);
  assert.ok(made);
});

test('before the leave bank, unpaid regular leave can be requested and uses none of the paid allowance', async () => {
  await apply(ann, { startKey: day(0), endKey: day(1) }); // both paid days
  await rejects(apply(ann, { startKey: day(2), endKey: day(2) }), 400, 'ALLOWANCE_EXCEEDED');
  const unpaid = await apply(ann, { startKey: day(2), endKey: day(3), category: 'unpaid' });
  assert.equal(unpaid.category, 'unpaid');
  const balance = await leaves.getBalance({ userId: ann._id, month: day(0).slice(0, 7), now: NOW });
  assert.equal(balance.reserved, 2);
});

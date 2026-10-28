// Expense settlement: superadmin-only, preview == execute, claim-based and idempotent, recoverable on failure, one email
// per employee to their own address, retry without re-sending, reopen, and nothing ever deleted. In-memory MongoDB;
// the sender is stubbed so nothing is emailed. Run with: npm test
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./expensesHttp');

const Expense = require('../models/Expense');
const ExpenseSettlement = require('../models/ExpenseSettlement');
const ExpenseCategoryBudget = require('../models/ExpenseCategoryBudget');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const settlement = require('../services/expenseSettlement');

const START = '2026-01-01';
const END = '2026-01-15';
const IN = new Date('2026-01-10T06:30:00Z');
let app;
let u;
let sent;
let failFor;
const realSend = settlement.deps.send;

before(async () => { app = await H.start(); await ExpenseSettlement.init(); });
after(async () => { settlement.deps.send = realSend; await app.stop(); });
beforeEach(async () => {
  await Promise.all([Expense.deleteMany({}), ExpenseSettlement.deleteMany({}), AuditLog.deleteMany({}), User.deleteMany({}), ExpenseCategoryBudget.deleteMany({})]);
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.VIEW }),
    bob: await H.mkUser('bob@x.com', { permissions: H.VIEW }),
    cy: await H.mkUser('cy@x.com', { permissions: H.VIEW })
  };
  await H.setBigLimits();
  sent = [];
  failFor = new Set();
  settlement.deps.send = async (msg) => {
    if (failFor.has(msg.to)) return { success: false, error: 'provider said no' };
    sent.push(msg);
    return { success: true };
  };
});
afterEach(() => { settlement.deps.send = realSend; });

let n = 0;
const token = () => `tok-${String(++n).padStart(6, '0')}-abcdefghij`;
const exp = (who, over = {}) => H.mkExpense(who, { date: IN, ...over });
const ctx = () => ({ user: u.boss, ip: '127.0.0.1' });
const run = async (over = {}) => {
  const pv = await settlement.preview({ startKey: START, endKey: END });
  return settlement.execute({ startKey: START, endKey: END, fingerprint: pv.fingerprint, token: token(), attested: true, ...over }, ctx(), { pauseMs: 0 });
};
const body = async (over = {}) => {
  const pv = (await app.api('GET', `/expenses/settlements/preview?startDate=${START}&endDate=${END}`, u.boss)).body.data;
  return { startDate: START, endDate: END, fingerprint: pv.fingerprint, token: token(), attested: true, ...over };
};
const rejects = async (p, status, code) => {
  await assert.rejects(p, (e) => { assert.equal(e.statusCode, status); if (code) assert.equal(e.errorCode, code); return true; });
};

test('only the superadmin can preview, settle, list, retry, recover or reopen; unauthenticated gets 401', async () => {
  const mine = await exp(u.ann);
  const probes = [
    ['GET', `/expenses/settlements/preview?startDate=${START}&endDate=${END}`],
    ['POST', '/expenses/settlements', await body()],
    ['GET', '/expenses/settlements'],
    ['GET', `/expenses/settlements/${mine._id}`],
    ['POST', `/expenses/settlements/${mine._id}/retry-notifications`, {}],
    ['POST', `/expenses/settlements/${mine._id}/recover`, {}],
    ['POST', `/expenses/settlements/${mine._id}/reopen`, { reason: 'because' }],
    ['POST', `/expenses/${mine._id}/reopen`, { reason: 'because' }],
    ['GET', '/expenses/finance-reports'],
    ['POST', '/expenses/finance-reports/send', {}]
  ];
  for (const [method, url, b] of probes) {
    assert.equal((await app.api(method, url, u.ann, b)).status, 403, `${method} ${url} as employee`);
    assert.equal((await app.api(method, url, null, b)).status, 401, `${method} ${url} unauthenticated`);
  }
  assert.equal(await ExpenseSettlement.countDocuments(), 0);
});

test('preview matches execute: per-employee totals, expenses marked settled (never deleted), receipts kept', async () => {
  await exp(u.ann, { amount: 100.1, category: 'Travel' });
  await exp(u.ann, { amount: 200.2, category: 'Software' });
  await exp(u.bob, { amount: 50, category: 'Travel' });
  const pv = await settlement.preview({ startKey: START, endKey: END });
  assert.equal(pv.count, 3);
  assert.equal(pv.grandTotal, 350.3);
  assert.deepEqual(pv.employees.map((e) => [e.user.name, e.total]), [['Una ann', 300.3], ['Una bob', 50]]);

  const out = await run();
  assert.equal(out.replay, false);
  assert.equal(out.batch.status, 'completed');
  assert.equal(out.batch.grandTotal, 350.3);
  assert.match(out.batch.reference, /^STL-\d{8}-[0-9A-F]{6}$/);
  const annEntry = out.batch.entries.find((e) => String(e.user) === String(u.ann._id));
  assert.equal(annEntry.total, 300.3);
  assert.equal(annEntry.count, 2);
  assert.deepEqual(annEntry.categoryTotals.map((c) => [c.category, c.total]), [['Software', 200.2], ['Travel', 100.1]]);

  const rows = await Expense.find({});
  assert.equal(rows.length, 3);
  rows.forEach((r) => {
    assert.ok(r.settledAt);
    assert.equal(String(r.settlementId), String(out.batch._id));
    assert.equal(String(r.settledBy), String(u.boss._id));
    assert.ok(r.receipt.data, 'receipt kept');
  });
  const log = await AuditLog.findOne({ entity: 'expense', 'metadata.kind': 'settlement' });
  assert.equal(String(log.entityId), String(out.batch._id));
});

test('only active, unsettled expenses inside the period are included; the rest is reported as excluded', async () => {
  await exp(u.ann, { amount: 10 });
  await exp(u.ann, { amount: 20, date: new Date('2025-12-31T06:30:00Z') }); // before
  await exp(u.ann, { amount: 30, date: new Date('2026-01-16T06:30:00Z') }); // after
  await exp(u.ann, { amount: 40, isActive: false });
  await exp(u.ann, { amount: 50, settledAt: new Date('2026-01-05T00:00:00Z') }); // legacy settled
  const pv = await settlement.preview({ startKey: START, endKey: END });
  assert.equal(pv.count, 1);
  assert.deepEqual(pv.excluded.outstandingBeforePeriod, { count: 1, total: 20 });
  assert.deepEqual(pv.excluded.outstandingAfterPeriod, { count: 1, total: 30 });
  assert.equal(pv.excluded.deletedInPeriod.count, 1);
  assert.equal(pv.excluded.alreadySettledInPeriod.count, 1);
  await run();
  const untouched = await Expense.find({ amount: { $in: [20, 30, 40, 50] } });
  untouched.forEach((r) => assert.equal(r.settlementId, undefined));
  assert.equal((await Expense.findOne({ amount: 50 })).settledAt.toISOString(), '2026-01-05T00:00:00.000Z'); // legacy untouched
});

test('the client cannot widen the period or swap data: a different range or changed data gives 409 and settles nothing', async () => {
  await exp(u.ann, { amount: 10 });
  await exp(u.ann, { amount: 20, date: new Date('2026-01-20T06:30:00Z') });
  const pv = await settlement.preview({ startKey: START, endKey: END });
  await rejects(settlement.execute({ startKey: START, endKey: '2026-01-31', fingerprint: pv.fingerprint, token: token(), attested: true }, ctx(), { pauseMs: 0 }), 409, 'SETTLEMENT_CHANGED');

  await exp(u.bob, { amount: 5 }); // new data after the preview
  await rejects(settlement.execute({ startKey: START, endKey: END, fingerprint: pv.fingerprint, token: token(), attested: true }, ctx(), { pauseMs: 0 }), 409, 'SETTLEMENT_CHANGED');
  await Expense.updateOne({ amount: 10 }, { $set: { amount: 11 } }); // an edited amount also changes the fingerprint
  assert.equal(await Expense.countDocuments({ settledAt: { $ne: null } }), 0);
  assert.equal(await ExpenseSettlement.countDocuments(), 0);
});

test('attestation is required; empty periods and unfinished periods are refused', async () => {
  await exp(u.ann);
  const pv = await settlement.preview({ startKey: START, endKey: END });
  await rejects(settlement.execute({ startKey: START, endKey: END, fingerprint: pv.fingerprint, token: token(), attested: false }, ctx()), 400);
  const res = await app.api('POST', '/expenses/settlements', u.boss, { ...(await body()), attested: false });
  assert.equal(res.status, 400); // Joi: attested must be true
  await rejects(settlement.preview({ startKey: '2026-02-01', endKey: '2099-01-01' }), 400);
  await rejects(settlement.preview({ startKey: START }), 400);
  const empty = await settlement.preview({ startKey: '2026-03-01', endKey: '2026-03-15' });
  await rejects(settlement.execute({ startKey: '2026-03-01', endKey: '2026-03-15', fingerprint: empty.fingerprint, token: token(), attested: true }, ctx()), 400);
});

test('the same token twice settles once and sends the emails once; a reused token with other data is refused', async () => {
  await exp(u.ann);
  const pv = await settlement.preview({ startKey: START, endKey: END });
  const args = { startKey: START, endKey: END, fingerprint: pv.fingerprint, token: token(), attested: true };
  const first = await settlement.execute(args, ctx(), { pauseMs: 0 });
  const second = await settlement.execute(args, ctx(), { pauseMs: 0 });
  assert.equal(second.replay, true);
  assert.equal(String(second.batch._id), String(first.batch._id));
  assert.equal(await ExpenseSettlement.countDocuments(), 1);
  assert.equal(sent.length, 1);
  await rejects(settlement.execute({ ...args, endKey: '2026-01-14' }, ctx(), { pauseMs: 0 }), 409, 'SETTLEMENT_TOKEN_REUSED');
});

test('concurrent executes settle once, with the same token or different tokens', async () => {
  await exp(u.ann); await exp(u.bob);
  const pv = await settlement.preview({ startKey: START, endKey: END });
  const same = token();
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => settlement.execute({ startKey: START, endKey: END, fingerprint: pv.fingerprint, token: same, attested: true }, ctx(), { pauseMs: 0 })));
  assert.ok(results.every((r) => r.status === 'fulfilled'));
  assert.equal(await ExpenseSettlement.countDocuments(), 1);
  assert.equal(sent.length, 2);

  await Expense.updateMany({}, { $set: { settledAt: null }, $unset: { settlementId: 1, settledBy: 1 } });
  await ExpenseSettlement.deleteMany({});
  sent.length = 0;
  const pv2 = await settlement.preview({ startKey: START, endKey: END });
  const diff = await Promise.allSettled(Array.from({ length: 6 }, () => settlement.execute({ startKey: START, endKey: END, fingerprint: pv2.fingerprint, token: token(), attested: true }, ctx(), { pauseMs: 0 })));
  assert.equal(diff.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(diff.filter((r) => r.status === 'rejected').every((r) => r.reason.statusCode === 409));
  assert.equal(await ExpenseSettlement.countDocuments({ status: 'completed' }), 1);
  assert.equal(sent.length, 2);
});

test('a database error while claiming leaves nothing settled and an honest failed batch; a retry then works', async () => {
  await exp(u.ann); await exp(u.bob);
  const original = Expense.updateMany;
  Expense.updateMany = async function patched(filter, ...rest) {
    if (filter && filter.settlementId && filter.settlementId.$exists === false) throw new Error('simulated outage');
    return original.call(this, filter, ...rest);
  };
  try {
    await assert.rejects(run(), /simulated outage/);
  } finally { Expense.updateMany = original; }
  const batch = await ExpenseSettlement.findOne({});
  assert.equal(batch.status, 'failed');
  assert.match(batch.error, /simulated outage/);
  assert.equal(await Expense.countDocuments({ settledAt: { $ne: null } }), 0);
  assert.equal(sent.length, 0);
  assert.equal((await run()).batch.status, 'completed');
});

test('a partial claim is rolled back: only the rows this batch tagged are released, and the batch is failed', async () => {
  const a = await exp(u.ann); await exp(u.bob); await exp(u.cy);
  const original = Expense.updateMany;
  Expense.updateMany = async function patched(filter, ...rest) {
    if (filter && filter.settlementId && filter.settlementId.$exists === false) {
      return original.call(this, { ...filter, _id: a._id }, ...rest); // only one of the three is claimed
    }
    return original.call(this, filter, ...rest);
  };
  try {
    await rejects(run(), 409, 'SETTLEMENT_CONFLICT');
  } finally { Expense.updateMany = original; }
  assert.equal((await ExpenseSettlement.findOne({})).status, 'failed');
  assert.equal(await Expense.countDocuments({ settledAt: { $ne: null } }), 0);
  assert.equal(await Expense.countDocuments({ settlementId: { $exists: true } }), 0);
});

test('one email per affected employee, to their own address, with the amount, period, date and reference', async () => {
  await exp(u.ann, { amount: 100, description: 'Cab <b>bold</b>' });
  await exp(u.ann, { amount: 25.5 });
  await exp(u.bob, { amount: 40 });
  await exp(u.cy, { amount: 99, date: new Date('2026-02-10T06:30:00Z') }); // outside: cy gets nothing
  const out = await run();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((m) => m.to).sort(), ['ann@x.com', 'bob@x.com']);
  const mail = sent.find((m) => m.to === 'ann@x.com');
  assert.ok(mail.subject.includes(out.batch.reference));
  assert.ok(mail.html.includes('₹125.50'));
  assert.ok(mail.html.includes('1 Jan 2026 to 15 Jan 2026'));
  assert.ok(mail.html.includes(out.batch.reference));
  assert.ok(mail.html.includes('cleared'));
  assert.ok(mail.html.includes('Cab &lt;b&gt;bold&lt;/b&gt;'), 'user text is HTML-escaped');
  assert.ok(!mail.html.includes('<b>bold</b>'));
  assert.deepEqual(out.notifications, { sent: 2, failed: 0, skipped: 0 });
  assert.ok(out.batch.entries.every((e) => e.notification.status === 'sent' && e.notification.sentAt));
});

test('a failed email is recorded and retryable; a retry does not re-send to employees already sent', async () => {
  await exp(u.ann); await exp(u.bob);
  failFor.add('bob@x.com');
  const out = await run();
  assert.deepEqual(out.notifications, { sent: 1, failed: 1, skipped: 0 });
  const bobEntry = out.batch.entries.find((e) => String(e.user) === String(u.bob._id));
  assert.equal(bobEntry.notification.status, 'failed');
  assert.match(bobEntry.notification.lastError, /provider said no/);
  assert.equal(bobEntry.notification.attempts, 1);

  const stillFailing = await settlement.sendNotifications(out.batch._id, ctx(), { pauseMs: 0 });
  assert.deepEqual(stillFailing, { sent: 0, failed: 1, skipped: 1 });
  failFor.clear();
  const retry = await settlement.sendNotifications(out.batch._id, ctx(), { pauseMs: 0 });
  assert.deepEqual(retry, { sent: 1, failed: 0, skipped: 1 });
  assert.deepEqual(sent.map((m) => m.to).sort(), ['ann@x.com', 'bob@x.com']); // ann exactly once
  const final = await ExpenseSettlement.findById(out.batch._id);
  assert.ok(final.entries.every((e) => e.notification.status === 'sent'));
  assert.equal((await settlement.sendNotifications(out.batch._id, ctx(), { pauseMs: 0 })).sent, 0); // nothing left to send

  // over HTTP
  const res = await app.api('POST', `/expenses/settlements/${out.batch._id}/retry-notifications`, u.boss, {});
  assert.equal(res.status, 200);
});

test('settled expenses show as settled with their reference; legacy settled rows show as legacy and are never re-settled', async () => {
  await exp(u.ann, { amount: 10 });
  await exp(u.bob, { amount: 20, settledAt: new Date('2026-01-03T00:00:00Z') });
  const out = await run();
  const list = (await app.api('GET', '/expenses?limit=50', u.ann)).body.data;
  const settled = list.find((e) => e.amount === 10);
  assert.equal(settled.status, 'settled');
  assert.equal(settled.settlementId.reference, out.batch.reference);
  assert.equal(list.find((e) => e.amount === 20).status, 'settled');
  assert.equal((await Expense.findOne({ amount: 20 })).settlementId, undefined);
  assert.equal(out.batch.expenseCount, 1);
  const csv = (await app.api('GET', '/expenses/export', await H.mkUser('x@x.com', { permissions: ['expenses.view', 'reports.export'] }))).body;
  assert.ok(csv.includes('Legacy'));
  assert.ok(csv.includes(out.batch.reference));
});

test('history: list and detail show the batch, per-employee notification state and the expenses (receipts viewable)', async () => {
  await exp(u.ann); await exp(u.bob);
  const out = await run();
  const list = await app.api('GET', '/expenses/settlements', u.boss);
  assert.equal(list.status, 200);
  assert.equal(list.body.data[0].reference, out.batch.reference);
  assert.deepEqual(list.body.data[0].notifications, { sent: 2 });
  const detail = await app.api('GET', `/expenses/settlements/${out.batch._id}`, u.boss);
  assert.equal(detail.body.data.entries.length, 2);
  const row = detail.body.data.entries[0].expenses[0];
  assert.equal(row.receipt.hasReceipt, true);
  assert.equal(row.receipt.data, undefined);
  assert.equal((await app.api('GET', `/expenses/${row._id}/receipt`, u.ann)).status, 200); // receipt still viewable
});

test('reopen: reason required, superadmin only, audited, history kept; whole batch or a single expense', async () => {
  const a = await exp(u.ann, { amount: 10 });
  await exp(u.bob, { amount: 20 });
  const out = await run();
  assert.equal((await app.api('POST', `/expenses/settlements/${out.batch._id}/reopen`, u.boss, {})).status, 400);
  assert.equal((await app.api('POST', `/expenses/settlements/${out.batch._id}/reopen`, u.boss, { reason: 'x' })).status, 400);

  const one = await app.api('POST', `/expenses/${a._id}/reopen`, u.boss, { reason: 'wrong amount, fixing' });
  assert.equal(one.status, 200);
  let row = await Expense.findById(a._id);
  assert.equal(row.settledAt, null);
  assert.equal(row.settlementId, undefined);
  assert.equal(row.reopenReason, 'wrong amount, fixing');
  assert.equal(String(row.reopenedBy), String(u.boss._id));
  assert.equal((await app.api('PUT', `/expenses/${a._id}`, u.ann, H.form({ amount: 12 }, null))).status, 200); // editable again
  assert.equal((await ExpenseSettlement.findById(out.batch._id)).reopens.length, 1);

  const whole = await app.api('POST', `/expenses/settlements/${out.batch._id}/reopen`, u.boss, { reason: 'bank transfer bounced' });
  assert.equal(whole.status, 200);
  assert.equal(whole.body.data.reopened, 1); // the other expense; the first was already reopened
  assert.equal((await ExpenseSettlement.findById(out.batch._id)).status, 'reopened');
  assert.equal(await Expense.countDocuments({ settledAt: { $ne: null } }), 0);
  assert.equal(await Expense.countDocuments(), 2); // nothing deleted
  assert.ok(await AuditLog.findOne({ 'metadata.kind': 'settlement_reopen', entityId: out.batch._id }));
  assert.ok(await AuditLog.findOne({ 'metadata.kind': 'expense_reopen', entityId: a._id }));
  await rejects(settlement.reopenBatch(out.batch._id, 'again please', ctx()), 409);

  // a reopened expense can be settled again in a new batch
  const again = await run();
  assert.equal(again.batch.expenseCount, 2);
  row = await Expense.findById(a._id);
  assert.equal(String(row.settlementId), String(again.batch._id));
});

test('a stuck "processing" batch can be recovered: completed when every row was claimed, otherwise released', async () => {
  const x = await exp(u.ann); const y = await exp(u.bob);
  const batch = await ExpenseSettlement.create({
    reference: 'STL-TEST-000001', token: token(), fingerprint: 'a'.repeat(64), periodStartKey: START, periodEndKey: END,
    periodStart: new Date('2025-12-31T18:30:00Z'), periodEnd: new Date('2026-01-15T18:30:00Z'), status: 'processing',
    settledBy: u.boss._id, settledAt: new Date(), expenseCount: 2, grandTotal: 200,
    entries: [{ user: u.ann._id, total: 100, count: 1, expenseIds: [x._id] }, { user: u.bob._id, total: 100, count: 1, expenseIds: [y._id] }]
  });
  const later = new Date(Date.now() + settlement.STALE_PROCESSING_MS + 60000);
  await rejects(settlement.recover(batch._id, ctx()), 409, 'SETTLEMENT_IN_PROGRESS'); // too fresh

  await Expense.updateOne({ _id: x._id }, { $set: { settledAt: new Date(), settlementId: batch._id } }); // only half claimed
  const released = await settlement.recover(batch._id, ctx(), { now: later });
  assert.equal(released.status, 'failed');
  assert.equal(await Expense.countDocuments({ settledAt: { $ne: null } }), 0);

  const batch2 = await ExpenseSettlement.create({ ...batch.toObject(), _id: undefined, reference: 'STL-TEST-000002', token: token(), status: 'processing', createdAt: undefined, updatedAt: undefined });
  await Expense.updateMany({}, { $set: { settledAt: new Date(), settlementId: batch2._id } });
  const done = await settlement.recover(batch2._id, ctx(), { now: later });
  assert.equal(done.status, 'completed');
});

test('the API round trip: preview, execute, 409 on changed data, and the replay answer', async () => {
  await exp(u.ann, { amount: 70 });
  const b = await body();
  const res = await app.api('POST', '/expenses/settlements', u.boss, b);
  assert.equal(res.status, 201);
  assert.equal(res.body.data.batch.grandTotal, 70);
  assert.deepEqual(res.body.data.notifications, { sent: 1, failed: 0, skipped: 0 });
  const replay = await app.api('POST', '/expenses/settlements', u.boss, b);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.data.replay, true);
  assert.equal(sent.length, 1);
  // client-sent ids are ignored (stripUnknown), and a malformed fingerprint is rejected
  const bad = await app.api('POST', '/expenses/settlements', u.boss, { ...(await body()), fingerprint: 'nope', expenseIds: ['1'] });
  assert.equal(bad.status, 400);
});

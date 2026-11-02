// Hiding settled expenses from the superadmin's list: superadmin only, a flag and nothing more (still settled, still in
// budgets, the Finance report, the employee's own list and the CSV), range preview == execute, restore, and reopen
// clearing the flag. In-memory MongoDB; the sender is stubbed so nothing is emailed. Run with: npm test
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./expensesHttp');

const Expense = require('../models/Expense');
const ExpenseSettlement = require('../models/ExpenseSettlement');
const ExpenseCategoryBudget = require('../models/ExpenseCategoryBudget');
const ExpenseReportRun = require('../models/ExpenseReportRun');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const settlement = require('../services/expenseSettlement');
const hiding = require('../services/expenseHiding');
const budgets = require('../services/expenseBudgets');
const report = require('../services/expenseFinanceReport');

const START = '2026-01-01';
const END = '2026-01-15';
const IN = new Date('2026-01-10T06:30:00Z');
let app;
let u;
let sent;
const realSend = settlement.deps.send;
const realReportSend = report.deps.send;

before(async () => { app = await H.start(); await Promise.all([ExpenseSettlement.init(), ExpenseReportRun.init()]); });
after(async () => { settlement.deps.send = realSend; report.deps.send = realReportSend; await app.stop(); });
beforeEach(async () => {
  await Promise.all([Expense.deleteMany({}), ExpenseSettlement.deleteMany({}), ExpenseReportRun.deleteMany({}), AuditLog.deleteMany({}), User.deleteMany({}), ExpenseCategoryBudget.deleteMany({})]);
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: [...H.VIEW, 'reports.export'] }),
    bob: await H.mkUser('bob@x.com', { permissions: H.VIEW })
  };
  await H.setBigLimits();
  sent = [];
  settlement.deps.send = async (msg) => { sent.push(msg); return { success: true }; };
  report.deps.send = async () => ({ success: true });
});
afterEach(() => { settlement.deps.send = realSend; report.deps.send = realReportSend; });

let n = 0;
const token = () => `tok-${String(++n).padStart(6, '0')}-abcdefghij`;
const exp = (who, over = {}) => H.mkExpense(who, { date: IN, ...over });
const ctx = () => ({ user: u.boss, ip: '127.0.0.1' });
const settle = async (over = {}) => {
  const pv = await settlement.preview({ startKey: START, endKey: END });
  return settlement.execute({ startKey: START, endKey: END, fingerprint: pv.fingerprint, token: token(), attested: true, ...over }, ctx(), { pauseMs: 0 });
};
const legacy = (who, over = {}) => exp(who, { settledAt: new Date('2026-01-12T00:00:00Z'), ...over });
const ids = (res) => res.body.data.map((r) => String(r._id));
const list = (user, q = '') => app.api('GET', `/expenses?limit=100${q}`, user);
const rejects = async (p, status, code) => {
  await assert.rejects(p, (e) => { assert.equal(e.statusCode, status); if (code) assert.equal(e.errorCode, code); return true; });
};

test('only the superadmin can preview, hide, hide a range or restore; unauthenticated gets 401', async () => {
  const mine = await legacy(u.ann);
  const probes = [
    ['GET', '/expenses/hidden/preview'],
    ['POST', '/expenses/hidden', { fingerprint: 'a'.repeat(64), reason: 'tidy up' }],
    ['POST', `/expenses/${mine._id}/hide`, { reason: 'tidy up' }],
    ['POST', `/expenses/${mine._id}/restore`, {}]
  ];
  for (const [method, url, b] of probes) {
    assert.equal((await app.api(method, url, u.ann, b)).status, 403, `${method} ${url} as employee`);
    assert.equal((await app.api(method, url, null, b)).status, 401, `${method} ${url} unauthenticated`);
  }
  assert.equal((await Expense.findById(mine._id)).hiddenAt, null);
});

test('hide one settled expense: needs a reason, stays settled and active, leaves the superadmin list, audited with amount and batch reference', async () => {
  const a = await exp(u.ann, { amount: 321 });
  const out = await settle();
  const ref = out.batch.reference;
  const hideUrl = `/expenses/${a._id}/hide`;

  assert.equal((await app.api('POST', hideUrl, u.boss, {})).status, 400);
  assert.equal((await app.api('POST', hideUrl, u.boss, { reason: 'x' })).status, 400);
  const res = await app.api('POST', hideUrl, u.boss, { reason: 'checked and paid' });
  assert.equal(res.status, 200);

  const row = await Expense.findById(a._id);
  assert.ok(row.hiddenAt);
  assert.equal(String(row.hiddenBy), String(u.boss._id));
  assert.equal(row.hideReason, 'checked and paid');
  assert.ok(row.settledAt, 'still settled');
  assert.equal(row.isActive, true, 'still active');
  assert.equal(String(row.settlementId), String(out.batch._id), 'still in its batch');
  assert.ok(row.receipt.data, 'receipt kept');

  assert.equal(ids(await list(u.boss)).includes(String(a._id)), false);
  const log = await AuditLog.findOne({ entity: 'expense', entityId: a._id, 'metadata.kind': 'expense_hide' });
  assert.equal(log.metadata.amount, 321);
  assert.equal(log.metadata.settlementReference, ref);
  assert.equal(log.metadata.reason, 'checked and paid');
  assert.equal(String(log.user), String(u.boss._id));
});

test('only a settled, not-yet-hidden expense can be hidden', async () => {
  const outstanding = await exp(u.ann);
  const settledOne = await legacy(u.ann);
  assert.equal((await app.api('POST', `/expenses/${outstanding._id}/hide`, u.boss, { reason: 'not paid yet' })).status, 409);
  assert.equal((await app.api('POST', `/expenses/${settledOne._id}/hide`, u.boss, { reason: 'first time' })).status, 200);
  assert.equal((await app.api('POST', `/expenses/${settledOne._id}/hide`, u.boss, { reason: 'second time' })).status, 409);
  assert.equal((await app.api('POST', `/expenses/${new H.mongoose.Types.ObjectId()}/hide`, u.boss, { reason: 'no such one' })).status, 404);
  const deleted = await legacy(u.ann, { isActive: false });
  assert.equal((await app.api('POST', `/expenses/${deleted._id}/hide`, u.boss, { reason: 'was deleted' })).status, 404);
  assert.equal((await Expense.findById(outstanding._id)).hiddenAt, null);
});

test('the superadmin list can leave hidden rows out, show them too, or show only them; employees always see everything and never see the flag', async () => {
  const shown = await exp(u.ann, { description: 'still showing' });
  const hidden = await legacy(u.ann, { description: 'tucked away' });
  await app.api('POST', `/expenses/${hidden._id}/hide`, u.boss, { reason: 'house keeping' });

  assert.deepEqual(ids(await list(u.boss)), [String(shown._id)]);
  assert.deepEqual(ids(await list(u.boss, '&hidden=exclude')), [String(shown._id)]);
  assert.deepEqual(ids(await list(u.boss, '&hidden=only')), [String(hidden._id)]);
  assert.deepEqual(ids(await list(u.boss, '&hidden=include')).sort(), [String(shown._id), String(hidden._id)].sort());

  // the employee's own list, and everyone else's, is unchanged, whatever they ask for
  for (const who of [u.ann, u.bob]) {
    assert.deepEqual(ids(await list(who)).sort(), [String(shown._id), String(hidden._id)].sort());
    assert.deepEqual(ids(await list(who, '&hidden=only')).sort(), [String(shown._id), String(hidden._id)].sort());
  }
  const row = (await list(u.ann)).body.data.find((r) => String(r._id) === String(hidden._id));
  assert.equal(row.hiddenAt, undefined);
  assert.equal(row.hiddenBy, undefined);
  assert.equal(row.hideReason, undefined);
  assert.equal(row.access.canHide, false);
  assert.equal(row.access.canRestore, false);

  const bossRow = (await list(u.boss, '&hidden=only')).body.data[0];
  assert.ok(bossRow.hiddenAt);
  assert.equal(bossRow.access.canRestore, true);
  assert.equal(bossRow.access.canHide, false);
  assert.equal((await list(u.boss)).body.data[0].access.canHide, false, 'an outstanding expense cannot be hidden');
});

test('hiding changes nothing else: the monthly category limit still counts it, and so does the Finance report and the CSV', async () => {
  await exp(u.ann, { amount: 500, category: 'Travel' });
  const hidden = await legacy(u.ann, { amount: 700, category: 'Travel' });
  const spentBefore = await budgets.getSpentPaise('Travel', IN);
  await app.api('POST', `/expenses/${hidden._id}/hide`, u.boss, { reason: 'house keeping' });
  assert.equal(await budgets.getSpentPaise('Travel', IN), spentBefore, 'the limit stays used for the whole month');
  assert.equal(spentBefore, 120000);

  // the Finance report for 1 to 15 January, run on the 16th
  const result = await report.runFinanceReport({ now: new Date('2026-01-16T04:00:00Z') });
  assert.equal(result.status, 'sent');
  assert.equal(result.expenses, 2);
  assert.equal(result.total, 1200);

  const csv = await app.api('GET', '/expenses/export', u.ann);
  assert.equal(csv.status, 200);
  assert.equal((csv.body.match(/Taxi/g) || []).length, 2, 'the export includes hidden expenses');
});

test('deleting an unsettled expense still frees the limit, as before', async () => {
  const mine = await exp(u.ann, { amount: 400, category: 'Travel' });
  assert.equal(await budgets.getSpentPaise('Travel', IN), 40000);
  assert.equal((await app.api('DELETE', `/expenses/${mine._id}`, u.ann, {})).status, 200);
  assert.equal(await budgets.getSpentPaise('Travel', IN), 0);
});

test('restore: shows the expense again, it stays settled, no reason needed, audited; a second restore is refused', async () => {
  const a = await legacy(u.ann, { amount: 55 });
  await app.api('POST', `/expenses/${a._id}/hide`, u.boss, { reason: 'house keeping' });
  assert.equal((await app.api('POST', `/expenses/${a._id}/restore`, u.boss, {})).status, 200);

  const row = await Expense.findById(a._id);
  assert.equal(row.hiddenAt, null);
  assert.equal(row.hiddenBy, undefined);
  assert.equal(row.hideReason, undefined);
  assert.ok(row.settledAt, 'restoring does not un-settle');
  assert.deepEqual(ids(await list(u.boss)), [String(a._id)]);
  assert.ok(await AuditLog.findOne({ entityId: a._id, 'metadata.kind': 'expense_restore' }));
  assert.equal((await app.api('POST', `/expenses/${a._id}/restore`, u.boss, {})).status, 409);
  assert.equal((await app.api('POST', `/expenses/${new H.mongoose.Types.ObjectId()}/restore`, u.boss, {})).status, 404);
});

test('hide a range: preview matches what is hidden, legacy and batch expenses both included, outstanding and deleted left alone', async () => {
  const batched = await exp(u.ann, { amount: 100 });
  await settle();
  const old = await legacy(u.bob, { amount: 40, date: new Date('2025-11-05T06:30:00Z') });
  const outstanding = await exp(u.ann, { amount: 9, date: new Date('2026-02-03T06:30:00Z') });
  const gone = await legacy(u.ann, { amount: 8, isActive: false });

  const pv = (await app.api('GET', '/expenses/hidden/preview', u.boss)).body.data; // no dates: every settled expense
  assert.equal(pv.range, null);
  assert.equal(pv.count, 2);
  assert.equal(pv.total, 140);
  assert.equal(pv.legacyCount, 1);
  assert.equal(pv.batchCount, 1);

  const narrow = (await app.api('GET', `/expenses/hidden/preview?startDate=${START}&endDate=${END}`, u.boss)).body.data;
  assert.equal(narrow.count, 1);
  assert.equal(narrow.total, 100);

  const res = await app.api('POST', '/expenses/hidden', u.boss, { fingerprint: pv.fingerprint, reason: 'all settled and checked' });
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.data.count, res.body.data.total], [2, 140]);

  assert.ok((await Expense.findById(batched._id)).hiddenAt);
  assert.ok((await Expense.findById(old._id)).hiddenAt);
  assert.equal((await Expense.findById(outstanding._id)).hiddenAt, null);
  assert.equal((await Expense.findById(gone._id)).hiddenAt, null);
  assert.equal(await Expense.countDocuments(), 4, 'nothing deleted');
  assert.equal(await AuditLog.countDocuments({ 'metadata.kind': 'expense_hide' }), 2, 'one audit entry per expense');
  assert.ok(await AuditLog.findOne({ 'metadata.kind': 'expense_hide_range', 'metadata.count': 2 }));
  assert.equal((await Expense.findById(batched._id)).settlementId.toString().length, 24, 'still in its batch');
});

test('hide a range by dates only touches that range, and needs both dates or neither', async () => {
  const inRange = await legacy(u.ann, { amount: 10 });
  const outOfRange = await legacy(u.ann, { amount: 20, date: new Date('2026-03-10T06:30:00Z') });
  const pv = (await app.api('GET', `/expenses/hidden/preview?startDate=${START}&endDate=${END}`, u.boss)).body.data;
  assert.deepEqual([pv.count, pv.range.startKey, pv.range.endKey], [1, START, END]);
  const res = await app.api('POST', '/expenses/hidden', u.boss, { startDate: START, endDate: END, fingerprint: pv.fingerprint, reason: 'january is done' });
  assert.equal(res.status, 200);
  assert.ok((await Expense.findById(inRange._id)).hiddenAt);
  assert.equal((await Expense.findById(outOfRange._id)).hiddenAt, null);

  assert.equal((await app.api('GET', `/expenses/hidden/preview?startDate=${START}`, u.boss)).status, 400);
  assert.equal((await app.api('GET', `/expenses/hidden/preview?startDate=${END}&endDate=${START}`, u.boss)).status, 400);
});

test('the client cannot swap the data: a stale fingerprint, a different range or a missing reason hides nothing', async () => {
  await legacy(u.ann, { amount: 10 });
  const pv = await hiding.preview({});
  await rejects(hiding.hideRange({ startKey: START, endKey: END, fingerprint: pv.fingerprint, reason: 'wider than previewed' }, ctx()), 409, 'HIDE_CHANGED');

  await legacy(u.bob, { amount: 5 }); // new data after the preview
  await rejects(hiding.hideRange({ fingerprint: pv.fingerprint, reason: 'data moved on' }, ctx()), 409, 'HIDE_CHANGED');
  assert.equal(await Expense.countDocuments({ hiddenAt: { $ne: null } }), 0);

  const fresh = await hiding.preview({});
  assert.equal((await app.api('POST', '/expenses/hidden', u.boss, { fingerprint: fresh.fingerprint })).status, 400);
  assert.equal((await app.api('POST', '/expenses/hidden', u.boss, { fingerprint: fresh.fingerprint, reason: 'no' })).status, 400);
  assert.equal((await app.api('POST', '/expenses/hidden', u.boss, { fingerprint: 'not-a-hash', reason: 'valid reason' })).status, 400);
  assert.equal(await Expense.countDocuments({ hiddenAt: { $ne: null } }), 0);
});

test('nothing to hide is a clear 400, and hiding twice in a row cannot hide anything again', async () => {
  const empty = await hiding.preview({});
  assert.equal(empty.count, 0);
  await rejects(hiding.hideRange({ fingerprint: empty.fingerprint, reason: 'nothing here' }, ctx()), 400);

  await legacy(u.ann);
  const pv = await hiding.preview({});
  await hiding.hideRange({ fingerprint: pv.fingerprint, reason: 'first go' }, ctx());
  await rejects(hiding.hideRange({ fingerprint: pv.fingerprint, reason: 'second go' }, ctx()), 409, 'HIDE_CHANGED');
});

test('settle with "hide after settling": the batch settles and emails as usual, the expenses are also hidden from the superadmin list only', async () => {
  const a = await exp(u.ann, { amount: 100 });
  const b = await exp(u.bob, { amount: 50 });
  const out = await settle({ hideAfter: true });
  assert.equal(out.batch.status, 'completed');
  assert.equal(sent.length, 2, 'the confirmation emails are unchanged');

  for (const x of [a, b]) {
    const row = await Expense.findById(x._id);
    assert.ok(row.settledAt);
    assert.ok(row.hiddenAt);
    assert.equal(row.hideReason, 'Hidden when settled');
  }
  assert.deepEqual(ids(await list(u.boss)), []);
  assert.equal((await list(u.ann)).body.data.length, 2, 'employees still see them');

  // and without the option nothing is hidden
  const c = await exp(u.ann, { amount: 7, date: new Date('2026-01-11T06:30:00Z') });
  await settle();
  assert.equal((await Expense.findById(c._id)).hiddenAt, null);
});

test('the settle route accepts hideAfter and passes it on', async () => {
  const a = await exp(u.ann);
  const pv = (await app.api('GET', `/expenses/settlements/preview?startDate=${START}&endDate=${END}`, u.boss)).body.data;
  const res = await app.api('POST', '/expenses/settlements', u.boss, { startDate: START, endDate: END, fingerprint: pv.fingerprint, token: token(), attested: true, hideAfter: true });
  assert.equal(res.status, 201);
  assert.ok((await Expense.findById(a._id)).hiddenAt);
});

test('the settlement detail still shows hidden expenses, flagged as hidden', async () => {
  const a = await exp(u.ann);
  const out = await settle({ hideAfter: true });
  const detail = (await app.api('GET', `/expenses/settlements/${out.batch._id}`, u.boss)).body.data;
  const shown = detail.entries.flatMap((e) => e.expenses).find((x) => String(x._id) === String(a._id));
  assert.ok(shown, 'the batch still lists it');
  assert.ok(shown.hiddenAt);
  assert.equal(detail.grandTotal, 100, 'the batch total is unchanged');
});

test('reopening an expense, or its whole batch, shows it again: no row is left unsettled and invisible', async () => {
  const a = await exp(u.ann);
  const b = await exp(u.bob);
  const out = await settle({ hideAfter: true });

  const one = await app.api('POST', `/expenses/${a._id}/reopen`, u.boss, { reason: 'wrong amount, fixing' });
  assert.equal(one.status, 200);
  let row = await Expense.findById(a._id);
  assert.equal(row.settledAt, null);
  assert.equal(row.hiddenAt, null);
  assert.equal(row.hiddenBy, undefined);
  assert.ok(ids(await list(u.boss)).includes(String(a._id)));

  const whole = await app.api('POST', `/expenses/settlements/${out.batch._id}/reopen`, u.boss, { reason: 'bank transfer bounced' });
  assert.equal(whole.status, 200);
  row = await Expense.findById(b._id);
  assert.equal(row.settledAt, null);
  assert.equal(row.hiddenAt, null);
  assert.equal(await Expense.countDocuments({ hiddenAt: { $ne: null } }), 0);
  assert.equal(ids(await list(u.boss)).length, 2);
});

test('a hidden expense is still protected like any settled expense: nobody can edit or delete it through the normal routes', async () => {
  const a = await legacy(u.ann);
  await app.api('POST', `/expenses/${a._id}/hide`, u.boss, { reason: 'house keeping' });
  assert.equal((await app.api('DELETE', `/expenses/${a._id}`, u.ann, {})).status, 409);
  assert.equal((await app.api('DELETE', `/expenses/${a._id}`, u.boss, {})).status, 409);
  assert.equal((await Expense.findById(a._id)).isActive, true);
});

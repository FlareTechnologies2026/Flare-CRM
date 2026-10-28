// Expenses: the shared monthly limit of every category (aggregation across employees, enforcement on create and edit,
// unconfigured vs zero, IST month edges, concurrency, superadmin-only changes, audit). In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./expensesHttp');

const Expense = require('../models/Expense');
const ExpenseCategoryBudget = require('../models/ExpenseCategoryBudget');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');

let app;
let u;
before(async () => { app = await H.start(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await Promise.all([Expense.deleteMany({}), ExpenseCategoryBudget.deleteMany({}), AuditLog.deleteMany({}), User.deleteMany({})]);
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.VIEW }),
    bob: await H.mkUser('bob@x.com', { permissions: H.VIEW }),
    viewer: await H.mkUser('viewer@x.com', { permissions: ['expenses.view'] })
  };
});

const limit = (category, monthlyLimit) => ExpenseCategoryBudget.updateOne({ category }, { $set: { monthlyLimit } }, { upsert: true });
const add = (user, over) => app.api('POST', '/expenses', user, H.form(H.fields({ date: '2026-10-10', ...over })));
const edit = (user, id, over) => app.api('PUT', `/expenses/${id}`, user, H.form(over, null));
const usage = async (category, month = '2026-10') => (await app.api('GET', `/expenses/budgets?month=${month}`, u.viewer)).body.data.categories.find((c) => c.category === category);

test('spend is the combined total of all employees, and each category uses its own limit', async () => {
  await limit('Travel', 1000);
  await limit('Software', 300);
  assert.equal((await add(u.ann, { amount: 600 })).status, 201);
  assert.equal((await add(u.bob, { amount: 400 })).status, 201); // exactly at the limit is allowed
  const over = await add(u.ann, { amount: 0.01 });
  assert.equal(over.status, 400);
  assert.equal(over.body.code, 'CATEGORY_LIMIT_EXCEEDED');
  assert.match(over.body.message, /Travel/);
  assert.equal((await add(u.ann, { amount: 300, category: 'Software' })).status, 201); // another category, its own limit
  const t = await usage('Travel');
  assert.deepEqual([t.limit, t.spent, t.remaining, t.state, t.percentUsed], [1000, 1000, 0, 'reached', 100]);
});

test('over-limit message says how much is left; the 80% warning state shows', async () => {
  await limit('Travel', 1000);
  await add(u.ann, { amount: 850 });
  assert.equal((await usage('Travel')).state, 'warning');
  const res = await add(u.bob, { amount: 200 });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /Only ₹150 is left/);
});

test('an unconfigured category is rejected (never unlimited); zero means nothing allowed; Snacks has a bootstrap default', async () => {
  const none = await add(u.ann, { amount: 10, category: 'Marketing' });
  assert.equal(none.status, 400);
  assert.equal(none.body.code, 'CATEGORY_LIMIT_NOT_CONFIGURED');
  assert.equal((await usage('Marketing')).state, 'not_configured');

  await limit('Marketing', 0);
  const zero = await add(u.ann, { amount: 10, category: 'Marketing' });
  assert.equal(zero.status, 400);
  assert.equal(zero.body.code, 'CATEGORY_LIMIT_EXCEEDED'); // a configured limit of 0, not "not configured"
  assert.equal((await usage('Marketing')).state, 'reached');

  const snacks = await usage('Snacks');
  assert.deepEqual([snacks.limit, snacks.limitSource], [2000, 'default']);
  assert.equal((await add(u.ann, { amount: 2000, category: 'Snacks' })).status, 201);
  const more = await add(u.bob, { amount: 1, category: 'Snacks' });
  assert.equal(more.body.code, 'SNACKS_LIMIT_EXCEEDED'); // the code the old UI knows
});

test('editing: amount up is checked (the expense itself is left out), amount down is free', async () => {
  await limit('Travel', 1000);
  const a = await add(u.ann, { amount: 600 });
  await add(u.bob, { amount: 300 });
  assert.equal((await edit(u.ann, a.body.data._id, { amount: 700 })).status, 200); // 700 + 300 = 1000
  const tooMuch = await edit(u.ann, a.body.data._id, { amount: 700.01 });
  assert.equal(tooMuch.status, 400);
  assert.equal((await edit(u.ann, a.body.data._id, { amount: 100 })).status, 200);
  assert.equal((await usage('Travel')).spent, 400);
});

test('editing: moving to another category checks the destination and frees the source', async () => {
  await limit('Travel', 500);
  await limit('Software', 100);
  const a = await add(u.ann, { amount: 500 });
  const blocked = await edit(u.ann, a.body.data._id, { category: 'Software' });
  assert.equal(blocked.status, 400);
  assert.match(blocked.body.message, /Software/);
  await limit('Software', 600);
  assert.equal((await edit(u.ann, a.body.data._id, { category: 'Software' })).status, 200);
  assert.equal((await usage('Travel')).spent, 0);
  assert.equal((await usage('Software')).spent, 500);
});

test('editing: moving the date into another month checks that month and frees the old one', async () => {
  await limit('Travel', 500);
  await add(u.bob, { amount: 400, date: '2026-11-05' });
  const a = await add(u.ann, { amount: 300, date: '2026-10-20' });
  assert.equal((await edit(u.ann, a.body.data._id, { date: '2026-11-06' })).status, 400); // 400 + 300 > 500
  assert.equal((await edit(u.ann, a.body.data._id, { date: '2026-10-21' })).status, 200);
  assert.equal((await edit(u.ann, a.body.data._id, { description: 'renamed' })).status, 200); // not limit-related
});

test('months are IST calendar months: 23:59:59 IST on the 31st is October, 00:00 IST on the 1st is November', async () => {
  await limit('Travel', 100);
  assert.equal((await add(u.ann, { amount: 100, date: '2026-10-31T18:29:59Z' })).status, 201);
  assert.equal((await add(u.ann, { amount: 100, date: '2026-10-31T18:30:00Z' })).status, 201); // 1 Nov 00:00 IST: a new month
  assert.equal((await add(u.ann, { amount: 1, date: '2026-10-31T18:29:59Z' })).status, 400);
  assert.equal((await add(u.ann, { amount: 1, date: '2026-11-30T18:29:59Z' })).status, 400);
  assert.equal((await usage('Travel', '2026-10')).spent, 100);
  assert.equal((await usage('Travel', '2026-11')).spent, 100);
});

test('soft-deleted expenses do not count towards the limit', async () => {
  await limit('Travel', 500);
  const a = await add(u.ann, { amount: 500 });
  assert.equal((await add(u.bob, { amount: 1 })).status, 400);
  await app.api('DELETE', `/expenses/${a.body.data._id}`, u.ann);
  assert.equal((await add(u.bob, { amount: 500 })).status, 201);
});

test('parallel submissions cannot push the shared total past the limit', async () => {
  await limit('Travel', 1000);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => add(i % 2 ? u.ann : u.bob, { amount: 300 })));
  const ok = results.filter((r) => r.status === 201).length;
  assert.equal(ok, 3); // 3 x 300 = 900; a fourth would be 1200
  assert.ok(results.every((r) => r.status === 201 || r.status === 400));
  assert.equal((await usage('Travel')).spent, 900);
});

test('amounts are rounded to 2 decimals and bounded; sums have no float drift', async () => {
  await limit('Travel', 1);
  for (let i = 0; i < 10; i += 1) assert.equal((await add(u.ann, { amount: 0.1 })).status, 201);
  assert.equal((await add(u.ann, { amount: 0.01 })).status, 400); // 10 x 0.1 is exactly 1.00
  assert.equal((await add(u.ann, { amount: 0 })).status, 400);
  assert.equal((await add(u.ann, { amount: -5 })).status, 400);
  assert.equal((await add(u.ann, { amount: 1000000.01 })).status, 400);
});

test('only the superadmin can change a limit; lowering below spend is allowed, flagged and audited', async () => {
  await limit('Travel', 1000);
  await add(u.ann, { amount: 800, date: new Date().toISOString() });
  assert.equal((await app.api('PUT', '/expenses/budgets/Travel', u.ann, { monthlyLimit: 5 })).status, 403);
  assert.equal((await app.api('PUT', '/expenses/budgets/Travel', null, { monthlyLimit: 5 })).status, 401);
  assert.equal((await app.api('PUT', '/expenses/budgets/Nonsense', u.boss, { monthlyLimit: 5 })).status, 400);
  assert.equal((await app.api('PUT', '/expenses/budgets/Travel', u.boss, { monthlyLimit: -1 })).status, 400);

  const low = await app.api('PUT', '/expenses/budgets/Travel', u.boss, { monthlyLimit: 100 });
  assert.equal(low.status, 200);
  assert.equal(low.body.data.belowCurrentSpend, true);
  assert.equal(await Expense.countDocuments({ isActive: true }), 1); // nothing is removed retroactively
  const log = await AuditLog.findOne({ entity: 'expense', 'metadata.kind': 'budget_limit' });
  assert.equal(log.changes.before.limit, 1000);
  assert.equal(log.changes.after.limit, 100);
  assert.equal(String(log.user), String(u.boss._id));
  const row = (await app.api('GET', '/expenses/budgets', u.viewer)).body.data.categories.find((c) => c.category === 'Travel');
  assert.equal(row.state, 'reached');
  assert.equal(row.overBy, 700);
  assert.equal(String(row.updatedBy._id), String(u.boss._id));
});

test('everyone with expenses.view can read usage; the month parameter is validated', async () => {
  assert.equal((await app.api('GET', '/expenses/budgets', u.viewer)).status, 200);
  assert.equal((await app.api('GET', '/expenses/budgets?month=2026-13', u.viewer)).status, 400);
  const nobody = await H.mkUser('nobody@x.com', { permissions: [] });
  assert.equal((await app.api('GET', '/expenses/budgets', nobody)).status, 403);
});

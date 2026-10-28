// Expenses: who may change what (ownership, expenses.manage_all, superadmin, settled rows), soft delete, and receipts
// (formats, spoofed types, size, streaming, no bytes in lists). In-memory MongoDB; nothing is emailed. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./expensesHttp');

const Expense = require('../models/Expense');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const ACCESS_LEVEL_DEFAULTS = require('../utils/accessLevelDefaults');

let app;
let u;
before(async () => { app = await H.start(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await Promise.all([Expense.deleteMany({}), AuditLog.deleteMany({}), User.deleteMany({})]);
  await H.setBigLimits();
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.VIEW }),
    bob: await H.mkUser('bob@x.com', { permissions: H.VIEW }),
    lead: await H.mkUser('lead@x.com', { permissions: [...H.VIEW, 'expenses.manage_all'] }),
    viewer: await H.mkUser('viewer@x.com', { permissions: ['expenses.view'] }),
    nobody: await H.mkUser('nobody@x.com', { permissions: [] })
  };
});

const create = (user, over, file, opts) => app.api('POST', '/expenses', user, H.form(H.fields(over), file, opts));
const edit = (user, id, over, file, opts) => app.api('PUT', `/expenses/${id}`, user, H.form(over, file, opts));

// ---- ownership ------------------------------------------------------------------------------------------------------

test('an employee can create, edit and delete their own unsettled expense; paidBy defaults to them', async () => {
  const made = await create(u.ann, {});
  assert.equal(made.status, 201);
  assert.equal(String(made.body.data.paidBy._id), String(u.ann._id));
  const id = made.body.data._id;
  assert.equal((await edit(u.ann, id, { description: 'Cab, corrected' })).status, 200);
  assert.equal((await app.api('DELETE', `/expenses/${id}`, u.ann)).status, 200);
});

test('an employee cannot edit or delete another employee\'s expense, even by calling the API directly', async () => {
  const theirs = await H.mkExpense(u.bob);
  assert.equal((await edit(u.ann, theirs._id, { description: 'hijack' })).status, 403);
  assert.equal((await app.api('DELETE', `/expenses/${theirs._id}`, u.ann)).status, 403);
  const row = await Expense.findById(theirs._id);
  assert.equal(row.description, 'Taxi');
  assert.equal(row.isActive, true);
});

test('expenses.manage_all and superadmin can change anyone\'s unsettled expense', async () => {
  const theirs = await H.mkExpense(u.bob);
  assert.equal((await edit(u.lead, theirs._id, { description: 'by lead' })).status, 200);
  assert.equal((await edit(u.boss, theirs._id, { description: 'by boss' })).status, 200);
  assert.equal((await app.api('DELETE', `/expenses/${theirs._id}`, u.lead)).status, 200);
});

test('the person who submitted an expense for someone else can still manage it while it is unsettled', async () => {
  const forBob = await create(u.lead, { paidBy: String(u.bob._id) });
  assert.equal(forBob.status, 201);
  assert.equal(String(forBob.body.data.createdBy._id), String(u.lead._id));
  const row = await Expense.findById(forBob.body.data._id);
  await Expense.updateOne({ _id: row._id }, { $set: { createdBy: u.ann._id } }); // ann submitted it for bob
  assert.equal((await edit(u.ann, row._id, { description: 'submitter edit' })).status, 200);
});

test('ordinary users cannot create for another person or reassign paidBy; manage_all and superadmin can', async () => {
  assert.equal((await create(u.ann, { paidBy: String(u.bob._id) })).status, 403);
  const mine = await H.mkExpense(u.ann);
  assert.equal((await edit(u.ann, mine._id, { paidBy: String(u.bob._id) })).status, 403);
  assert.equal(String((await Expense.findById(mine._id)).paidBy), String(u.ann._id));
  assert.equal((await edit(u.ann, mine._id, { paidBy: String(u.ann._id) })).status, 200); // naming yourself is fine
  assert.equal((await create(u.lead, { paidBy: String(u.bob._id) })).status, 201);
  assert.equal((await edit(u.boss, mine._id, { paidBy: String(u.bob._id) })).status, 200);
  await User.updateOne({ _id: u.nobody._id }, { $set: { isActive: false } });
  assert.equal((await create(u.boss, { paidBy: String(u.nobody._id) })).status, 400); // not an active user
});

test('the request body cannot set createdBy, settledAt, isActive or settlement fields', async () => {
  const evil = { createdBy: String(u.bob._id), settledAt: '2026-10-01', isActive: 'false', settlementId: String(u.bob._id), settledBy: String(u.bob._id), deletedBy: String(u.bob._id) };
  const made = await create(u.ann, evil);
  assert.equal(made.status, 201);
  let row = await Expense.findById(made.body.data._id);
  assert.equal(String(row.createdBy), String(u.ann._id));
  assert.equal(row.settledAt, null);
  assert.equal(row.isActive, true);
  assert.equal(row.settlementId, undefined);
  assert.equal((await edit(u.ann, row._id, { description: 'again', ...evil })).status, 200);
  row = await Expense.findById(row._id);
  assert.equal(row.settledAt, null);
  assert.equal(row.isActive, true);
  assert.equal(row.settledBy, undefined);
  assert.equal(String(row.createdBy), String(u.ann._id));
});

test('settled expenses cannot be edited or deleted by anyone, superadmin included', async () => {
  const settled = await H.mkExpense(u.ann, { settledAt: new Date() });
  for (const who of [u.ann, u.lead, u.boss]) {
    assert.equal((await edit(who, settled._id, { description: 'x' })).status, 409);
    assert.equal((await app.api('DELETE', `/expenses/${settled._id}`, who)).status, 409);
  }
  assert.equal((await Expense.findById(settled._id)).isActive, true);
});

test('permission checks: 401 without a token, 403 without the permission or for non-superadmin on limits', async () => {
  const mine = await H.mkExpense(u.ann);
  assert.equal((await app.api('GET', '/expenses', null)).status, 401);
  assert.equal((await app.api('GET', '/expenses', u.nobody)).status, 403);
  assert.equal((await app.api('POST', '/expenses', u.viewer, H.form(H.fields()))).status, 403);
  assert.equal((await edit(u.viewer, mine._id, { description: 'x' })).status, 403);
  assert.equal((await app.api('DELETE', `/expenses/${mine._id}`, u.viewer)).status, 403);
  assert.equal((await app.api('PUT', '/expenses/budgets/Travel', u.lead, { monthlyLimit: 5 })).status, 403);
  assert.equal((await app.api('GET', `/expenses/${mine._id}/receipt`, null)).status, 401);
  assert.equal((await app.api('GET', `/expenses/${mine._id}/receipt`, u.nobody)).status, 403);
  assert.equal((await app.api('GET', '/expenses/export', u.ann)).status, 403); // needs reports.export
});

test('delete is always a soft delete (superadmin too): the row and its receipt stay, with who and when', async () => {
  const mine = await H.mkExpense(u.ann);
  assert.equal((await app.api('DELETE', `/expenses/${mine._id}`, u.boss, { reason: 'duplicate' })).status, 200);
  const row = await Expense.findById(mine._id);
  assert.ok(row, 'the expense must still exist');
  assert.equal(row.isActive, false);
  assert.equal(String(row.deletedBy), String(u.boss._id));
  assert.ok(row.deletedAt);
  assert.equal(row.deleteReason, 'duplicate');
  assert.ok(row.receipt.data, 'the receipt must be kept');
  assert.equal((await app.api('GET', `/expenses/${mine._id}`, u.ann)).status, 404);
  const log = await AuditLog.findOne({ entity: 'expense', action: 'delete', entityId: mine._id });
  assert.ok(log);
});

test('edits and creates are audited with before/after of the changed fields only', async () => {
  const made = await create(u.ann, { amount: 100 });
  await edit(u.ann, made.body.data._id, { amount: 150, description: 'Cab to client' }, null);
  const log = await AuditLog.findOne({ entity: 'expense', action: 'update', entityId: made.body.data._id });
  assert.deepEqual(log.changes.before, { amount: 100 });
  assert.deepEqual(log.changes.after, { amount: 150 });
  assert.ok(!JSON.stringify(log.toObject()).includes(H.pdfBytes().toString('base64').slice(0, 20)), 'no receipt bytes in the audit log');
});

test('the new permission exists and is in no default access level', () => {
  const { PERMISSIONS } = require('../utils/permissions');
  assert.ok(PERMISSIONS.includes('expenses.manage_all'));
  Object.values(ACCESS_LEVEL_DEFAULTS).forEach((list) => assert.ok(!list.includes('expenses.manage_all')));
});

test('no code path permanently deletes expenses', () => {
  const fs = require('fs');
  const path = require('path');
  const dirs = ['controllers', 'routes', 'services', 'utils'].map((d) => path.join(__dirname, '..', d));
  for (const dir of dirs) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      assert.ok(!/Expense\.(deleteMany|deleteOne|findByIdAndDelete|findOneAndDelete|remove)\b/.test(src), `${f} must not hard-delete expenses`);
    }
  }
});

// ---- receipts -------------------------------------------------------------------------------------------------------

test('PDF, JPEG and PNG receipts are accepted and stored by their real type', async () => {
  const pdf = await create(u.ann, {}, H.pdfBytes(), { mime: 'application/pdf', name: 'a.pdf' });
  const jpg = await create(u.ann, {}, H.jpegBytes(), { mime: 'image/jpeg', name: 'b.jpeg' });
  const png = await create(u.ann, {}, H.pngBytes(), { mime: 'image/png', name: 'c.png' });
  assert.deepEqual([pdf.status, jpg.status, png.status], [201, 201, 201]);
  assert.equal((await Expense.findById(jpg.body.data._id)).receipt.contentType, 'image/jpeg');
  assert.equal((await Expense.findById(png.body.data._id)).receipt.filename, 'c.png');
});

test('a spoofed type is rejected: wrong bytes behind an allowed mimetype, and a disallowed mimetype', async () => {
  const fake = await create(u.ann, {}, Buffer.from('<script>alert(1)</script>'), { mime: 'application/pdf', name: 'x.pdf' });
  assert.equal(fake.status, 400);
  assert.match(fake.body.message, /valid PDF, JPG or PNG/);
  const html = await create(u.ann, {}, H.pdfBytes(), { mime: 'text/html', name: 'x.html' });
  assert.equal(html.status, 400);
  assert.equal(await Expense.countDocuments(), 0);
});

test('an oversize receipt is rejected, and a receipt is required on create', async () => {
  const big = await create(u.ann, {}, Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2 * 1024 * 1024 + 10)]));
  assert.equal(big.status, 400);
  assert.match(big.body.message, /2 MB/);
  assert.equal((await create(u.ann, {}, null)).status, 400);
});

test('a receipt sent as JSON in the body is ignored, so it cannot bypass the file checks', async () => {
  const res = await app.api('POST', '/expenses', u.ann, { ...H.fields(), receipt: { data: 'PGgxPmhpPC9oMT4=', contentType: 'text/html', filename: 'x.html', size: 10 } });
  assert.equal(res.status, 400);
  assert.equal(await Expense.countDocuments(), 0);
});

test('editing without a file keeps the receipt; a new file replaces it and is audited', async () => {
  const made = await create(u.ann, {}, H.pdfBytes(), { name: 'first.pdf' });
  const id = made.body.data._id;
  assert.equal((await edit(u.ann, id, { remarks: 'note' }, null)).status, 200);
  assert.equal((await Expense.findById(id)).receipt.filename, 'first.pdf');
  assert.equal((await edit(u.ann, id, {}, H.pngBytes(), { mime: 'image/png', name: 'second.png' })).status, 200);
  const row = await Expense.findById(id);
  assert.equal(row.receipt.filename, 'second.png');
  assert.equal(row.receipt.contentType, 'image/png');
  const log = await AuditLog.findOne({ entityId: id, action: 'update', 'changes.after.receipt.filename': 'second.png' });
  assert.ok(log);
});

test('list and detail responses carry no receipt bytes, only a summary', async () => {
  await H.mkExpense(u.ann);
  const list = await app.api('GET', '/expenses', u.bob);
  assert.equal(list.status, 200);
  const row = list.body.data[0];
  assert.equal(row.receipt.hasReceipt, true);
  assert.equal(row.receipt.data, undefined);
  assert.ok(!JSON.stringify(list.body).includes(H.pdfBytes().toString('base64').slice(0, 20)));
  const one = await app.api('GET', `/expenses/${row._id}`, u.bob);
  assert.equal(one.body.data.receipt.data, undefined);
});

test('the receipt endpoint streams the file with safe headers', async () => {
  const mine = await H.mkExpense(u.ann);
  const res = await app.api('GET', `/expenses/${mine._id}/receipt`, u.bob); // company-wide view
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-disposition'), /^inline; filename="r\.pdf"$/);
  assert.ok(res.raw.subarray(0, 5).toString() === '%PDF-');
});

test('soft-deleting keeps the receipt readable by the superadmin database record, and list excludes the row', async () => {
  const mine = await H.mkExpense(u.ann);
  await app.api('DELETE', `/expenses/${mine._id}`, u.ann);
  assert.ok((await Expense.findById(mine._id)).receipt.data);
  assert.equal((await app.api('GET', '/expenses', u.ann)).body.data.length, 0);
});

// ---- list filters ---------------------------------------------------------------------------------------------------

test('list filters: IST date range includes the whole end day, status, employee, amount, escaped search, clamped limit', async () => {
  await H.mkExpense(u.ann, { description: 'Lunch (team)', amount: 50, category: 'Snacks', date: new Date('2026-10-15T18:00:00Z') }); // 15 Oct 23:30 IST
  await H.mkExpense(u.bob, { description: 'Flight', amount: 900, date: new Date('2026-10-15T18:30:00Z') }); // 16 Oct 00:00 IST
  await H.mkExpense(u.bob, { description: 'Old', amount: 10, settledAt: new Date(), date: new Date('2026-09-01T06:30:00Z') });

  const day = await app.api('GET', '/expenses?startDate=2026-10-15&endDate=2026-10-15', u.ann);
  assert.deepEqual(day.body.data.map((e) => e.description), ['Lunch (team)']);
  assert.equal((await app.api('GET', '/expenses?status=settled', u.ann)).body.data.length, 1);
  assert.equal((await app.api('GET', '/expenses?status=outstanding', u.ann)).body.data.length, 2);
  assert.equal((await app.api('GET', `/expenses?paidBy=${u.bob._id}`, u.ann)).body.data.length, 2);
  assert.equal((await app.api('GET', '/expenses?minAmount=100', u.ann)).body.data.length, 1);
  assert.equal((await app.api('GET', '/expenses?search=' + encodeURIComponent('(team'), u.ann)).body.data.length, 1); // regex chars are literal
  assert.equal((await app.api('GET', '/expenses?limit=100000', u.ann)).status, 400); // clamped by validation
  assert.equal((await app.api('GET', '/expenses?startDate=2026-13-45', u.ann)).status, 400);
  assert.deepEqual((await app.api('GET', '/expenses?sort=amount_desc', u.ann)).body.data.map((e) => e.amount), [900, 50, 10]);
});

test('CSV export neutralises formulas, needs reports.export, and is audited', async () => {
  const exporter = await H.mkUser('exp@x.com', { permissions: ['expenses.view', 'reports.export'] });
  await H.mkExpense(u.ann, { description: '=HYPERLINK("http://evil")', remarks: '@cmd' });
  const res = await app.api('GET', '/expenses/export', exporter);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.ok(res.body.includes(`"'=HYPERLINK(""http://evil"")"`));
  assert.ok(res.body.includes(`"'@cmd"`));
  assert.ok(await AuditLog.findOne({ entity: 'expense', action: 'export' }));
});

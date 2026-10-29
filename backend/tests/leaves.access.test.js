// Leaves over HTTP: who may do what, the lifecycle (legal and illegal transitions, 409s, concurrent actions), the policy
// route and the audit trail. In-memory MongoDB; email is mocked. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./leavesHttp');

const Leave = require('../models/Leave');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const { PERMISSIONS } = require('../utils/permissions');
const ACCESS_LEVEL_DEFAULTS = require('../utils/accessLevelDefaults');

let app;
let u;
let mail;
const MON = H.firstMonday('2099-03');
const day = (n) => H.addDays(MON, n);

before(async () => { app = await H.start(); mail = H.mockMail(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.settle();
  await H.reset();
  mail.sent.length = 0;
  mail.failWith = null;
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE }),
    bob: await H.mkUser('bob@x.com', { permissions: H.EMPLOYEE }),
    rev: await H.mkUser('rev@x.com', { permissions: H.REVIEWER }),
    rev2: await H.mkUser('rev2@x.com', { permissions: H.REVIEWER }),
    over: await H.mkUser('over@x.com', { permissions: H.OVERRIDER }),
    viewer: await H.mkUser('viewer@x.com', { permissions: ['leaves.view'] }),
    nobody: await H.mkUser('nobody@x.com', { permissions: [] })
  };
});

const body = (over = {}) => ({ leaveType: 'monthly_paid', startDate: day(0), endDate: day(0), reason: 'Family event', ...over });
const apply = (user, over) => app.api('POST', '/leaves', user, body(over));
const decide = (user, id, status, adminComments) => app.api('PATCH', `/leaves/${id}/status`, user, { status, adminComments });
const mk = async (user, over) => (await apply(user, over)).body.data._id;

test('the new permission is in every list and nobody gets it by default', () => {
  assert.ok(PERMISSIONS.includes('leaves.override'));
  assert.deepEqual(PERMISSIONS, User.schema.path('permissions').caster.enumValues);
  for (const level of Object.values(ACCESS_LEVEL_DEFAULTS)) assert.ok(!level.includes('leaves.override'));
  assert.deepEqual(ACCESS_LEVEL_DEFAULTS.fte.filter((p) => p.startsWith('leaves.')), ['leaves.view', 'leaves.create']);
  assert.ok(ACCESS_LEVEL_DEFAULTS.admin.includes('leaves.manage')); // existing holders keep what they had
});

test('every route needs a login and the right permission', async () => {
  const id = await mk(u.ann);
  for (const [method, url] of [['GET', '/leaves'], ['POST', '/leaves'], ['GET', '/leaves/balance'], ['PATCH', `/leaves/${id}/status`], ['POST', `/leaves/${id}/cancel`], ['DELETE', `/leaves/${id}`], ['GET', '/leaves/policy']]) {
    assert.equal((await app.api(method, url, null, method === 'GET' ? undefined : {})).status, 401, `${method} ${url}`);
  }
  assert.equal((await app.api('GET', '/leaves', u.nobody)).status, 403);
  assert.equal((await apply(u.viewer)).status, 403);
  assert.equal((await decide(u.ann, id, 'Approved')).status, 403);
  assert.equal((await decide(u.viewer, id, 'Approved')).status, 403);
  assert.equal((await app.api('POST', `/leaves/${id}/admin-cancel`, u.rev, { reason: 'because' })).status, 403);
  assert.equal((await app.api('DELETE', `/leaves/${id}`, u.rev, { reason: 'because' })).status, 403);
  assert.equal((await app.api('PUT', '/leaves/policy', u.over, { regularAllowanceDays: 5 })).status, 403);
  assert.equal((await app.api('POST', '/leaves/notifications/retry', u.rev)).status, 403);
});

test('employees see only their own leave and balance; reviewers see everyone\'s', async () => {
  const annId = await mk(u.ann);
  await mk(u.bob, { startDate: day(1), endDate: day(1) });
  assert.equal((await app.api('GET', '/leaves', u.ann)).body.data.length, 1);
  assert.equal((await app.api('GET', `/leaves/${annId}`, u.bob)).status, 404);
  assert.equal((await app.api('GET', `/leaves?user=${u.bob._id}`, u.ann)).body.data.length, 1); // the filter is ignored for employees
  const mine = (await app.api('GET', `/leaves/balance?userId=${u.bob._id}&month=2099-03`, u.ann)).body.data;
  assert.equal(mine.reserved, 1); // ann's own balance (1 day reserved), not bob's, even though they asked for bob's
  assert.equal((await app.api('GET', `/leaves/balance?userId=${u.bob._id}&month=2099-03`, u.rev)).body.data.reserved, 1);
  assert.equal((await app.api('GET', '/leaves', u.rev)).body.data.length, 2);
  assert.equal((await app.api('GET', '/leaves?limit=100000', u.rev)).status, 400); // clamped by validation
});

test('search treats user input as text, not as a pattern', async () => {
  await mk(u.ann, { reason: 'Wedding (family) [2]' });
  assert.equal((await app.api('GET', '/leaves?search=' + encodeURIComponent('(family)'), u.rev)).body.data.length, 1);
  assert.equal((await app.api('GET', '/leaves?search=' + encodeURIComponent('.*'), u.rev)).body.data.length, 0);
  assert.equal((await app.api('GET', '/leaves?search=' + encodeURIComponent('(['), u.rev)).status, 200);
});

test('reviewers approve and reject; reject needs a reason; the decision is recorded once with history and an audit entry', async () => {
  const id = await mk(u.ann);
  assert.equal((await decide(u.rev, id, 'Rejected')).status, 400);
  const ok = await decide(u.rev, id, 'Approved', 'Enjoy');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.status, 'Approved');
  assert.deepEqual(ok.body.data.history.map((h) => h.action), ['submitted', 'approved']);
  const again = await decide(u.rev2, id, 'Rejected', 'Too late now');
  assert.equal(again.status, 409);
  assert.equal(await AuditLog.countDocuments({ entity: 'leave', action: 'status_change' }), 1);
  const rejected = await mk(u.ann, { startDate: day(2), endDate: day(2) });
  assert.equal((await decide(u.boss, rejected, 'Rejected', 'Not this week')).status, 200);
});

test('nobody can approve or reject their own request, not even with leaves.manage or as superadmin', async () => {
  const mine = await mk(u.rev);
  assert.equal((await decide(u.rev, mine, 'Approved')).status, 403);
  assert.equal((await decide(u.rev, mine, 'Rejected', 'no thanks')).status, 403);
  const boss = await mk(u.boss);
  assert.equal((await decide(u.boss, boss, 'Approved')).status, 403);
  assert.equal((await decide(u.rev2, mine, 'Approved')).status, 200); // someone else can
  assert.equal((await app.api('GET', '/leaves?queue=needs_review', u.rev)).body.data.length, 1); // only the superadmin's, not their own
});

test('the applicant cancels their own pending leave, and approved leave only before it starts; others cannot', async () => {
  const id = await mk(u.ann);
  assert.equal((await app.api('POST', `/leaves/${id}/cancel`, u.bob, {})).status, 403);
  const cancelled = await app.api('POST', `/leaves/${id}/cancel`, u.ann, { reason: 'Plans changed' });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'Cancelled');
  assert.equal((await app.api('POST', `/leaves/${id}/cancel`, u.ann, {})).status, 409);

  const future = await mk(u.ann, { startDate: day(8), endDate: day(8) });
  await decide(u.rev, future, 'Approved');
  assert.equal((await app.api('POST', `/leaves/${future}/cancel`, u.ann, {})).status, 200);
  const row = await Leave.findById(future); // the original decision stays on the record
  assert.deepEqual([row.status, String(row.reviewedBy), row.adminComments], ['Cancelled', String(u.rev._id), '']);
  assert.deepEqual(row.history.map((h) => h.action), ['submitted', 'approved', 'cancelled']);

  const started = await mk(u.ann, { startDate: day(10), endDate: day(10) });
  await decide(u.rev, started, 'Approved');
  await Leave.updateOne({ _id: started }, { $set: { startDate: new Date('2000-01-03T00:00:00Z'), endDate: new Date('2099-12-31T00:00:00Z') } });
  const refused = await app.api('POST', `/leaves/${started}/cancel`, u.ann, {});
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /already started/);
});

test('leaves.override cancels others\' approved leave with a reason; never their own; reviewers alone cannot', async () => {
  const id = await mk(u.ann);
  await decide(u.rev, id, 'Approved');
  assert.equal((await app.api('POST', `/leaves/${id}/admin-cancel`, u.over, {})).status, 400); // reason required
  const res = await app.api('POST', `/leaves/${id}/admin-cancel`, u.over, { reason: 'Client emergency' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.history.at(-1).action, 'admin_cancelled');
  assert.equal(res.body.data.reviewedBy.firstName, 'Una'); // reviewer kept
  const own = await mk(u.over, { startDate: day(2), endDate: day(2) });
  await decide(u.rev, own, 'Approved');
  assert.equal((await app.api('POST', `/leaves/${own}/admin-cancel`, u.over, { reason: 'for myself' })).status, 403);
  assert.equal((await app.api('DELETE', `/leaves/${own}`, u.over, { reason: 'for myself' })).status, 403);
});

test('delete is a soft delete with a reason: gone from lists and balances, still in the database, audited', async () => {
  const id = await mk(u.ann);
  assert.equal((await app.api('DELETE', `/leaves/${id}`, u.over, {})).status, 400);
  assert.equal((await app.api('DELETE', `/leaves/${id}`, u.over, { reason: 'Entered by mistake' })).status, 200);
  assert.equal((await app.api('GET', '/leaves', u.ann)).body.data.length, 0);
  assert.equal((await app.api('GET', '/leaves/balance?month=2099-03', u.ann)).body.data.reserved, 0);
  const row = await Leave.findById(id);
  assert.deepEqual([row.isActive, String(row.deletedBy), row.deleteReason], [false, String(u.over._id), 'Entered by mistake']);
  assert.equal((await app.api('DELETE', `/leaves/${id}`, u.over, { reason: 'again again' })).status, 404);
  assert.equal(await AuditLog.countDocuments({ entity: 'leave', action: 'delete' }), 1);
});

test('concurrent decisions: exactly one of approve, reject and cancel wins; the others get 409', async () => {
  const id = await mk(u.ann);
  const results = await Promise.all([
    decide(u.rev, id, 'Approved', 'a'), decide(u.rev2, id, 'Rejected', 'b rejection'),
    app.api('POST', `/leaves/${id}/cancel`, u.ann, {}), decide(u.rev, id, 'Approved', 'again')
  ]);
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.ok(results.filter((r) => r.status !== 200).every((r) => r.status === 409));
  const row = await Leave.findById(id);
  assert.equal(row.history.length, 2);
});

test('the policy route: anyone with leaves.view reads it (without the CEO address), only a superadmin changes it, and it is audited', async () => {
  const read = await app.api('GET', '/leaves/policy', u.ann);
  assert.equal(read.status, 200);
  assert.equal(read.body.data.regularAllowanceDays, 2);
  assert.equal(read.body.data.ceoRecipient, undefined);
  assert.equal((await app.api('GET', '/leaves/policy', u.boss)).body.data.ceoRecipient, 'ceo@flaretechnologies.in');
  assert.equal((await app.api('PUT', '/leaves/policy', u.boss, { regularAllowanceDays: 99 })).status, 400);
  assert.equal((await app.api('PUT', '/leaves/policy', u.boss, { ceoRecipient: 'not-an-email' })).status, 400);
  assert.equal((await app.api('PUT', '/leaves/policy', u.boss, { regularAllowanceDays: 3, junk: 1 })).status, 200);
  assert.equal((await app.api('GET', '/leaves/balance?month=2099-03', u.ann)).body.data.allowance, 3);
  const log = await AuditLog.findOne({ entity: 'settings', description: 'Leave policy changed' });
  assert.deepEqual([log.changes.before.regularAllowanceDays, log.changes.after.regularAllowanceDays], [2, 3]);
});

test('invalid requests are refused with plain messages and the form values stay the client\'s', async () => {
  assert.equal((await apply(u.ann, { reason: 'abc' })).status, 400); // regular: at least 5 characters
  assert.equal((await apply(u.ann, { leaveType: 'longer', reason: 'Too short for a formal application' .slice(0, 12) })).status, 400);
  assert.equal((await apply(u.ann, { startDate: '2099-02-30' })).status, 400);
  assert.equal((await apply(u.ann, { startDate: '2000-01-03', endDate: '2000-01-03' })).status, 400); // in the past
  assert.equal((await apply(u.ann, { startDate: day(6), endDate: day(6) })).status, 400); // only a Sunday
  const res = await apply(u.ann, { startDate: day(3), endDate: day(1) });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /end date/i);
});

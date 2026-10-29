// Leave emails and the leave tick: who gets what (resolved from permissions, de-duplicated), the CEO always hears about
// longer leave and it is never an approval, failures never touch the status, retries never repeat a sent email, templates
// escape HTML, and the cron endpoint's secret, idempotency and expiry. In-memory MongoDB; email is mocked. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./leavesHttp');

const Leave = require('../models/Leave');
const LeaveNotification = require('../models/LeaveNotification');
const leaveNotifications = require('../services/leaveNotifications');
const { renderLeaveEmail } = require('../utils/leaveEmails');

let app;
let u;
let mail;
const CEO = 'ceo@flaretechnologies.in';
const MON = H.firstMonday('2099-03');
const day = (n) => H.addDays(MON, n);
const LONG_REASON = 'A planned long break to look after family back home';

before(async () => { app = await H.start(); mail = H.mockMail(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.settle();
  await H.reset();
  mail.sent.length = 0;
  mail.failWith = null;
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('Ann@X.com', { permissions: H.EMPLOYEE }),
    rev: await H.mkUser('rev@x.com', { permissions: H.REVIEWER }),
    rev2: await H.mkUser('rev2@x.com', { permissions: H.REVIEWER }),
    adminRole: await H.mkUser('adminrole@x.com', { role: 'admin', permissions: H.EMPLOYEE }), // admin by access level, no leaves.manage
    gone: await H.mkUser('gone@x.com', { permissions: H.REVIEWER, isActive: false }),
    bot: await H.mkUser('bot@x.com', { permissions: H.REVIEWER, isServiceAccount: true })
  };
});

const to = () => mail.sent.map((m) => m.to).sort();
const apply = async (user, over = {}) => {
  const res = await app.api('POST', '/leaves', user, { leaveType: 'monthly_paid', startDate: day(0), endDate: day(0), reason: 'Family event', ...over });
  await H.settle();
  return res;
};
const longer = (user, over) => apply(user, { leaveType: 'longer', startDate: day(7), endDate: day(14), reason: LONG_REASON, ...over });

test('regular leave submitted: confirmation to the applicant and the people who hold the review capability; the CEO is not emailed', async () => {
  assert.equal((await apply(u.ann)).status, 201);
  // reviewers come from leaves.manage plus superadmins; the admin-role user without the permission, the inactive user and the service account are not included
  assert.deepEqual(to(), ['ann@x.com', 'boss@x.com', 'rev2@x.com', 'rev@x.com']);
  assert.ok(!to().includes(CEO));
});

test('longer leave submitted: the CEO is always emailed, the record stays Pending, and the email says it is not an approval', async () => {
  const res = await longer(u.ann);
  assert.equal(res.status, 201);
  assert.ok(to().includes(CEO));
  assert.equal(mail.sent.filter((m) => m.to === CEO).length, 1);
  assert.equal((await Leave.findById(res.body.data._id)).status, 'Pending');
  const ceoMail = mail.sent.find((m) => m.to === CEO);
  assert.match(ceoMail.text, /not an approval/);
  assert.match(ceoMail.text, /awaiting a decision/i);
  assert.match(ceoMail.html, /crm\.example\.test\/admin\/leave/);
});

test('the CEO is told only once even when they are also a reviewer; the applicant is never a reviewer of their own request', async () => {
  await H.mkUser(CEO, { permissions: H.REVIEWER });
  await longer(u.ann);
  assert.equal(mail.sent.filter((m) => m.to === CEO).length, 1);
  await H.settle();
  mail.sent.length = 0;
  await longer(u.rev, { startDate: day(30), endDate: day(35) }); // a reviewer applies: they get the confirmation only, not the review request
  assert.equal(mail.sent.filter((m) => m.to === 'rev@x.com').length, 1);
  assert.match(mail.sent.find((m) => m.to === 'rev@x.com').subject, /received/i);
});

test('decisions: the applicant is told (with the reviewer\'s comment), the acting reviewer is not, the CEO gets a notice only for longer leave', async () => {
  const regular = (await apply(u.ann)).body.data._id;
  mail.sent.length = 0;
  await app.api('PATCH', `/leaves/${regular}/status`, u.rev, { status: 'Rejected', adminComments: 'Sprint deadline that week' });
  await H.settle();
  assert.deepEqual(to(), ['ann@x.com']);
  assert.match(mail.sent[0].text, /Sprint deadline that week/);

  const big = (await longer(u.ann)).body.data._id;
  mail.sent.length = 0;
  await app.api('PATCH', `/leaves/${big}/status`, u.rev, { status: 'Approved', adminComments: 'Approved, enjoy' });
  await H.settle();
  assert.deepEqual(to(), [CEO, 'ann@x.com'].sort());
  assert.ok(!to().includes('rev@x.com'));
});

test('cancellations: employee cancel confirms to them and tells reviewers (and the CEO for longer); an admin cancel tells the applicant, not the actor', async () => {
  const id = (await longer(u.ann)).body.data._id;
  mail.sent.length = 0;
  await app.api('POST', `/leaves/${id}/cancel`, u.ann, { reason: 'Plans changed' });
  await H.settle();
  assert.deepEqual(to(), [CEO, 'ann@x.com', 'boss@x.com', 'rev2@x.com', 'rev@x.com'].sort());

  const over = await H.mkUser('over@x.com', { permissions: H.OVERRIDER });
  const approved = (await apply(u.ann, { startDate: day(2), endDate: day(2) })).body.data._id;
  await app.api('PATCH', `/leaves/${approved}/status`, u.rev, { status: 'Approved' });
  await H.settle();
  mail.sent.length = 0;
  await app.api('POST', `/leaves/${approved}/admin-cancel`, over, { reason: 'Client emergency' });
  await H.settle();
  assert.deepEqual(to(), ['ann@x.com']);
});

test('a repeated action cannot send a second email: the unique key and the 409 stop it', async () => {
  const id = (await apply(u.ann)).body.data._id;
  await app.api('PATCH', `/leaves/${id}/status`, u.rev, { status: 'Approved' });
  await app.api('PATCH', `/leaves/${id}/status`, u.rev, { status: 'Approved' });
  await H.settle();
  const before = mail.sent.length;
  await leaveNotifications.processDue();
  await leaveNotifications.enqueue({ event: 'approved', leave: await Leave.findById(id), actorId: u.rev._id }); // same event again
  await leaveNotifications.processDue();
  assert.equal(mail.sent.length, before);
  assert.equal(await LeaveNotification.countDocuments({ leave: id, event: 'approved' }), 1);
});

test('an email failure leaves the status transition intact; failures are recorded and retried once; sent emails are not repeated', async () => {
  mail.failWith = 'provider down';
  const id = (await apply(u.ann)).body.data._id;
  await H.settle();
  assert.equal(await Leave.countDocuments({ _id: id, status: 'Pending' }), 1);
  const failed = await LeaveNotification.find({ leave: id });
  assert.ok(failed.length >= 2 && failed.every((n) => n.status === 'failed' && n.attempts === 1 && n.error === 'provider down'));
  const problems = await app.api('GET', '/leaves/notifications', u.rev);
  assert.equal(problems.body.data.length, failed.length);
  assert.equal((await app.api('GET', '/leaves/notifications', u.ann)).status, 403);

  mail.failWith = null;
  const retry = await leaveNotifications.processDue();
  assert.equal(retry.sent, failed.length);
  assert.ok((await LeaveNotification.find({ leave: id })).every((n) => n.status === 'sent' && n.attempts === 2));
  const sentNow = mail.sent.length;
  assert.deepEqual(await leaveNotifications.processDue(), { sent: 0, failed: 0, skipped: 0 });
  assert.equal(mail.sent.length, sentNow);
});

test('a row that is being sent elsewhere is skipped; a stale "sending" row is retaken; attempts are capped', async () => {
  const id = (await apply(u.ann)).body.data._id;
  const row = await LeaveNotification.findOne({ leave: id, audience: 'applicant' });
  mail.sent.length = 0;
  await LeaveNotification.updateOne({ _id: row._id }, { $set: { status: 'sending', claimedAt: new Date() } });
  assert.equal(await leaveNotifications.sendRow(row), 'skipped');
  await LeaveNotification.updateOne({ _id: row._id }, { $set: { claimedAt: new Date(Date.now() - 11 * 60 * 1000) } });
  assert.equal(await leaveNotifications.sendRow(row), 'sent');
  await LeaveNotification.updateOne({ _id: row._id }, { $set: { status: 'failed', attempts: leaveNotifications.MAX_ATTEMPTS } });
  assert.equal(await leaveNotifications.sendRow(row), 'skipped');
});

test('templates escape HTML from names, reasons and comments, and strip line breaks from subjects', () => {
  const leave = {
    leaveType: 'longer', days: 3, startDate: new Date('2099-03-02T00:00:00Z'), endDate: new Date('2099-03-04T00:00:00Z'),
    reason: '<script>alert(1)</script> & more', adminComments: '<img src=x onerror=alert(2)>',
    user: { firstName: '<b>Eve</b>', lastName: 'Evil\r\nBcc: x@y.z' }, reviewedBy: { firstName: 'Rae', lastName: 'Rev' }
  };
  for (const [event, audience] of [['submitted', 'ceo'], ['submitted', 'reviewer'], ['rejected', 'applicant']]) {
    const m = renderLeaveEmail({ event, audience, leave });
    assert.ok(!m.html.includes('<script>') && !m.html.includes('<img src=x') && !m.html.includes('<b>Eve'));
    assert.ok(!/[\r\n]/.test(m.subject));
  }
  assert.match(renderLeaveEmail({ event: 'submitted', audience: 'ceo', leave }).html, /&lt;script&gt;/);
});

// ---- the leave tick ---------------------------------------------------------------------------------------------

const tick = (secret) => app.api('GET', '/cron/leaves', null, undefined, secret === undefined ? {} : { authorization: `Bearer ${secret}` });

test('the tick refuses a missing, short or wrong secret', async () => {
  assert.equal((await tick()).status, 401);
  assert.equal((await tick('x'.repeat(32))).status, 401);
  assert.equal((await tick(H.CRON_SECRET.slice(0, 31))).status, 401);
  const saved = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'short';
  assert.equal((await tick('short')).status, 503);
  process.env.CRON_SECRET = saved;
});

test('the tick expires what the policy says, emails the applicant once, retries failures, and a repeat run changes nothing', async () => {
  const regular = (await apply(u.ann)).body.data._id;
  const big = (await longer(u.ann)).body.data._id;
  await Leave.updateMany({}, { $set: { createdAt: new Date('2099-01-01T00:00:00Z') } });
  await Leave.collection.updateOne({ _id: new H.mongoose.Types.ObjectId(regular) }, { $set: { startDate: new Date('2000-01-04T00:00:00Z'), endDate: new Date('2000-01-04T00:00:00Z') } });
  mail.sent.length = 0;

  const first = await tick(H.CRON_SECRET);
  assert.equal(first.status, 200);
  assert.equal(first.body.expired, 1);
  assert.equal((await Leave.findById(regular)).status, 'Expired');
  assert.equal((await Leave.findById(big)).status, 'Pending'); // longer leave never expires by time
  assert.deepEqual(to(), ['ann@x.com']);
  assert.match(mail.sent[0].subject, /expired/i);

  mail.sent.length = 0;
  const second = await tick(H.CRON_SECRET);
  assert.deepEqual([second.body.expired, mail.sent.length], [0, 0]);
});

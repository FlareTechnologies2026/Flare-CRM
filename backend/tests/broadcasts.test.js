// Run with: npm test   (uses node:test + an in-memory MongoDB; no network sends — a fake sender is injected)
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.FROM_EMAIL = 'news@example.com';
process.env.FROM_NAME = 'Flare Test';

const Broadcast = require('../models/Broadcast');
const BroadcastDelivery = require('../models/BroadcastDelivery');
const BroadcastAttachment = require('../models/BroadcastAttachment');
const Investor = require('../models/Investor');
const Lead = require('../models/Lead');
const svc = require('../services/broadcasts');
const { sanitizeBroadcastHtml, htmlToText, renderBroadcastHtml, mergeHtml } = require('../utils/broadcastEmail');
const { classifyResendError } = require('../utils/resendBatch');
const { decodeUpload } = require('../utils/broadcastAttachments');
const { createBroadcast } = require('../validators/broadcast');

let mongod;
const admin = { _id: new mongoose.Types.ObjectId(), role: 'superadmin', permissions: [] };
const limited = (permissions) => ({ _id: new mongoose.Types.ObjectId(), role: 'fte', permissions });
const FAST = { pauseMs: 0 };

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Broadcast.init(), BroadcastDelivery.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([Broadcast.deleteMany({}), BroadcastDelivery.deleteMany({}), BroadcastAttachment.deleteMany({}), Lead.deleteMany({}), Investor.deleteMany({})]);
});

const addLeads = (n, extra = {}) =>
  Lead.insertMany(
    Array.from({ length: n }, (_, i) => ({ firstName: `F${i}`, lastName: 'L', email: `lead${i}@example.com`, company: 'Co', ...extra })),
    { ordered: true }
  );

// Fake sender: records every batch; behaviour can be scripted per call.
function fakeSender(script = []) {
  const calls = [];
  const fn = async (emails, key) => {
    calls.push({ emails, key });
    const step = script[calls.length - 1];
    if (typeof step === 'function') return step(emails, key);
    if (step) return step;
    return { kind: 'ok', ids: emails.map((_, i) => `id-${calls.length}-${i}`), rejected: [] };
  };
  fn.calls = calls;
  return fn;
}

const SENDER = 'marketing@flaretechnologies.in';
// Like the wizard: an approved sender plus explicit recipients (by default every active lead currently in the CRM).
const draft = async (over = {}) => {
  const leadIds = over.leadIds || (await Lead.find({ isActive: true }).select('_id').lean()).map((l) => String(l._id));
  return svc.create(admin, { subject: 'Hello {{first_name}}', preview: 'Preview', content: '<p>Hi {{first_name}},</p>', senderEmail: SENDER, leadIds, ...over });
};
const past = () => new Date(Date.now() - 1000);

// ---- validation / sanitising -----------------------------------------------------------------
test('validation: required fields and whitespace-only content', () => {
  const bad = createBroadcast.validate({ subject: ' ', preview: '', content: '<p><br></p>' }, { abortEarly: false });
  const fields = bad.error.details.map((d) => d.path[0]);
  assert.deepEqual(fields.sort(), ['content', 'preview', 'subject']);
});

test('sanitiser strips hostile HTML', () => {
  const out = sanitizeBroadcastHtml('<p onclick="x()">a<script>alert(1)</script><iframe src="//e"></iframe><a href="javascript:alert(1)">b</a><img src=x onerror=y></p>');
  assert.ok(!/script|iframe|onclick|onerror|javascript:|<img/i.test(out), out);
  assert.equal(htmlToText('<p>x</p>'), 'x');
});

test('merge: first name escaped, missing name falls back to "there"', () => {
  assert.equal(mergeHtml('Hi {{ First_Name }}', '<b>x</b>'), 'Hi &lt;b&gt;x&lt;/b&gt;');
  assert.equal(mergeHtml('Hi {{first_name}}', '  '), 'Hi there');
  assert.ok(renderBroadcastHtml({ content: '<p>{{first_name}}</p>', preview: 'p', keepTokens: true }).includes('{{first_name}}'));
});

test('error classification', () => {
  const k = (e) => classifyResendError(e).kind;
  assert.equal(k({ name: 'daily_quota_exceeded' }), 'quota');
  assert.equal(k({ name: 'rate_limit_exceeded', statusCode: 429 }), 'rate');
  assert.equal(k({ name: 'invalid_api_key', statusCode: 403 }), 'fatal');
  assert.equal(k({ name: 'validation_error', statusCode: 403, message: 'The domain is not verified' }), 'fatal');
  assert.equal(k({ name: 'internal_server_error', statusCode: 500 }), 'transient');
  assert.equal(k({ statusCode: null }), 'transient');
});

// ---- audience --------------------------------------------------------------------------------
test('audience: active only, invalid skipped, duplicates collapsed case-insensitively', async () => {
  await Lead.insertMany([
    { firstName: 'A', lastName: 'x', email: 'a@example.com', company: 'c' },
    { firstName: 'B', lastName: 'x', email: 'A@Example.com', company: 'c' },
    { firstName: 'C', lastName: 'x', email: 'c@example.com', company: 'c', isActive: false },
    { firstName: 'D', lastName: 'x', email: 'not-an-email', company: 'c' }
  ], { ordered: false }).catch(() => {}); // the schema's own email regex may reject some rows
  await Lead.collection.insertOne({ firstName: 'D', lastName: 'x', email: 'broken', company: 'c', isActive: true });
  const { recipients, skippedInvalid, duplicates } = await svc.resolveAudience();
  assert.deepEqual(recipients.map((r) => r.email), ['a@example.com']);
  assert.equal(duplicates, 1);
  assert.equal(skippedInvalid, 1);
});

// ---- sending ---------------------------------------------------------------------------------
test('broadcast now: batches of 100, correct sender, merged names, counters', async () => {
  await addLeads(230);
  const b = await draft();
  const sender = fakeSender();
  const done = await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.deepEqual(sender.calls.map((c) => c.emails.length), [100, 100, 30]);
  assert.equal(sender.calls[0].emails[0].from, 'Flare Test <marketing@flaretechnologies.in>');
  assert.equal(sender.calls[0].emails[0].subject, 'Hello F0');
  assert.match(sender.calls[0].emails[0].html, /Hi F0,/);
  assert.equal(done.status, 'sent');
  assert.equal(done.sentCount, 230);
  assert.equal(done.recipientCount, 230);
  assert.equal(await BroadcastDelivery.countDocuments({ status: 'sent' }), 230);
});

test('two concurrent sends: exactly one wins, nobody is emailed twice', async () => {
  await addLeads(5);
  const b = await draft();
  const sender = fakeSender();
  const results = await Promise.allSettled([svc.sendNow(admin, b.id, { sender, ...FAST }), svc.sendNow(admin, b.id, { sender, ...FAST })]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.statusCode, 409);
  assert.equal(sender.calls.flatMap((c) => c.emails).length, 5);
});

test('scheduled: not sent early; sent by processDue once due; racing ticks do not double-send', async () => {
  await addLeads(3);
  const when = new Date(Date.now() + 3_600_000);
  const b = await draft({ scheduledAt: when });
  assert.equal(b.status, 'scheduled');
  const sender = fakeSender();
  await svc.processDue({ sender, ...FAST });
  assert.equal(sender.calls.length, 0);

  const later = () => new Date(when.getTime() + 1000);
  await Promise.all([svc.processDue({ sender, now: later, ...FAST }), svc.processDue({ sender, now: later, ...FAST })]);
  assert.equal(sender.calls.flatMap((c) => c.emails).length, 3);
  assert.equal((await svc.get(b.id)).status, 'sent');
});

test('a deleted scheduled broadcast never sends', async () => {
  await addLeads(2);
  const b = await draft({ scheduledAt: new Date(Date.now() + 60_000) });
  await svc.remove(admin, b.id);
  const sender = fakeSender();
  await svc.processDue({ sender, now: () => new Date(Date.now() + 120_000), ...FAST });
  assert.equal(sender.calls.length, 0);
});

test('scheduling needs a future time and the send permission', async () => {
  await assert.rejects(draft({ scheduledAt: past() }), (e) => e.statusCode === 400 && e.errors[0].field === 'scheduledAt');
  const creator = limited(['broadcasts.create']);
  const input = { subject: 's', preview: 'p', content: '<p>x</p>' };
  await svc.create(creator, input); // draft is fine
  await assert.rejects(svc.create(creator, { ...input, scheduledAt: new Date(Date.now() + 60_000) }), (e) => e.statusCode === 403);
});

test('immutability: sent/sending cannot be edited, deleted or sent again; leads added later are not emailed', async () => {
  await addLeads(2);
  const b = await draft();
  const sender = fakeSender();
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  await addLeads(1, { email: 'late@example.com' }).catch(() => {});
  await assert.rejects(svc.update(admin, b.id, { subject: 'x' }), (e) => e.statusCode === 409);
  await assert.rejects(svc.remove(admin, b.id), (e) => e.statusCode === 409);
  await assert.rejects(svc.sendNow(admin, b.id, { sender, ...FAST }), (e) => e.statusCode === 409);
  assert.equal((await svc.get(b.id)).recipientCount, 2);
});

test('no recipients: refused up front; a legacy all-leads broadcast with no leads fails clearly', async () => {
  const b = await draft();
  await assert.rejects(svc.sendNow(admin, b.id, { sender: fakeSender(), ...FAST }), (e) => e.statusCode === 400 && e.errors[0].field === 'recipients');

  // created before recipients could be chosen: no senderEmail, audienceMode defaults to all_leads
  const legacy = await Broadcast.create({ subject: 's', preview: 'p', content: '<p>x</p>', status: 'draft' });
  const done = await svc.sendNow(admin, String(legacy._id), { sender: fakeSender(), ...FAST });
  assert.equal(done.status, 'failed');
  assert.match(done.lastError, /no leads/i);
});

test('legacy all-leads broadcast still sends to every active lead using the configured sender', async () => {
  await addLeads(3);
  const legacy = await Broadcast.create({ subject: 'Old', preview: 'p', content: '<p>x</p>', status: 'draft' });
  const sender = fakeSender();
  const done = await svc.sendNow(admin, String(legacy._id), { sender, ...FAST });
  assert.equal(done.sentCount, 3);
  assert.equal(sender.calls[0].emails[0].from, 'Flare Test <news@example.com>');
});

// ---- failure handling ------------------------------------------------------------------------
test('fatal config error: failed, recipients stay pending, Retry resumes', async () => {
  await addLeads(3);
  const b = await draft();
  const failed = await svc.sendNow(admin, b.id, { sender: fakeSender([{ kind: 'fatal', message: 'Domain not verified' }]), ...FAST });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.lastError, 'Domain not verified');
  assert.equal(await BroadcastDelivery.countDocuments({ status: 'pending' }), 3);

  const good = fakeSender();
  const done = await svc.retry(admin, b.id, { sender: good, ...FAST });
  assert.equal(done.status, 'sent');
  assert.equal(done.sentCount, 3);
});

test('quota: pauses with a message, then resumes via the scheduler', async () => {
  await addLeads(2);
  const b = await draft();
  const paused = await svc.sendNow(admin, b.id, { sender: fakeSender([{ kind: 'quota', message: 'Daily limit.' }]), ...FAST });
  assert.equal(paused.status, 'sending');
  assert.match(paused.lastError, /resume automatically/);
  const sender = fakeSender();
  await svc.processDue({ sender, ...FAST });
  assert.equal((await svc.get(b.id)).status, 'sent');
});

test('transient errors resume, then give up after 5', async () => {
  await addLeads(2);
  const b = await draft();
  const sender = fakeSender(Array(10).fill({ kind: 'transient', message: 'boom' }));
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  for (let i = 0; i < 4; i++) await svc.processDue({ sender, ...FAST });
  const final = await svc.get(b.id);
  assert.equal(final.status, 'failed');
  assert.equal(final.failedCount, 2);
  assert.equal(sender.calls.length, 5);
});

test('per-address rejections are counted; Retry re-sends only those', async () => {
  await addLeads(3);
  const b = await draft();
  const first = fakeSender([{ kind: 'ok', ids: ['a', null, 'c'], rejected: [{ index: 1, message: 'bad address' }] }]);
  const done = await svc.sendNow(admin, b.id, { sender: first, ...FAST });
  assert.equal(done.status, 'sent');
  assert.equal(done.sentCount, 2);
  assert.equal(done.failedCount, 1);

  const second = fakeSender();
  const retried = await svc.retry(admin, b.id, { sender: second, ...FAST });
  assert.deepEqual(second.calls[0].emails.map((e) => e.to[0]), ['lead1@example.com']);
  assert.equal(retried.sentCount, 3);
  assert.equal(retried.failedCount, 0);
});

test('worker crash: lease expiry resumes with the SAME idempotency key', async () => {
  await addLeads(3);
  const b = await draft();
  let firstKey;
  const crashing = async (emails, key) => { firstKey = key; throw new Error('process died'); };
  await assert.rejects(svc.sendNow(admin, b.id, { sender: crashing, ...FAST }));
  assert.equal((await svc.get(b.id)).status, 'sending');

  const sender = fakeSender();
  // still leased: nothing happens
  await svc.processDue({ sender, ...FAST });
  assert.equal(sender.calls.length, 0);
  // lease expired
  await svc.processDue({ sender, now: () => new Date(Date.now() + 5 * 60_000), ...FAST });
  assert.equal(sender.calls[0].key, firstKey);
  assert.equal((await svc.get(b.id)).status, 'sent');
});

test('rate limit: backs off and retries the same chunk with the same key', async () => {
  await addLeads(2);
  const b = await draft();
  const sender = fakeSender([{ kind: 'rate', message: 'slow down' }]);
  const done = await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.equal(done.status, 'sent');
  assert.equal(sender.calls[0].key, sender.calls[1].key);
});

// ---- attachments -----------------------------------------------------------------------------
const b64 = (buf) => buf.toString('base64');
const PDF = Buffer.from('%PDF-1.4\n% test\n');

test('attachments: validated by real content, stored, sent individually, cleaned up on delete', async () => {
  assert.throws(() => decodeUpload({ filename: 'x.exe', data: b64(Buffer.from('MZ')) }), /allowed file type/);
  assert.throws(() => decodeUpload({ filename: 'fake.pdf', data: b64(Buffer.from('MZ evil')) }), /real \.pdf/);
  assert.throws(() => decodeUpload({ filename: 'big.pdf', data: b64(Buffer.concat([PDF, Buffer.alloc(401 * 1024)])) }), /400 KB|KB or smaller/);
  assert.equal(decodeUpload({ filename: '../../a/b.pdf', data: b64(PDF) }).filename, 'b.pdf');

  await addLeads(2);
  const b = await draft({ attachments: [{ filename: 'doc.pdf', data: b64(PDF) }] });
  assert.equal(b.attachments.length, 1);
  assert.equal(await BroadcastAttachment.countDocuments(), 1);

  const sender = fakeSender();
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.equal(sender.calls[0].emails[0].attachments[0].filename, 'doc.pdf');
  assert.equal(sender.calls[0].emails[0].attachments[0].content.length, PDF.length);

  const b2 = await draft({ attachments: [{ filename: 'doc.pdf', data: b64(PDF) }] });
  await svc.remove(admin, b2.id);
  assert.equal(await BroadcastAttachment.countDocuments({ broadcast: b2.id }), 0);
});

test('editing: attachment list is the complete desired list', async () => {
  const b = await draft({ attachments: [{ filename: 'a.pdf', data: b64(PDF) }] });
  const kept = await svc.update(admin, b.id, { attachments: [{ id: b.attachments[0].id }, { filename: 'b.pdf', data: b64(PDF) }] });
  assert.equal(kept.attachments.length, 2);
  const dropped = await svc.update(admin, b.id, { attachments: [{ id: kept.attachments[1].id }] });
  assert.equal(dropped.attachments.length, 1);
  assert.equal(await BroadcastAttachment.countDocuments({ broadcast: b.id }), 1);
  const untouched = await svc.update(admin, b.id, { subject: 'New subject' });
  assert.equal(untouched.attachments.length, 1);
});

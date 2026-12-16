// Run with: npm test   (uses node:test + an in-memory MongoDB; no network sends — a fake sender is injected)
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.FROM_EMAIL = 'news@acme.in';
process.env.FROM_NAME = 'Flare Test';

const Broadcast = require('../models/Broadcast');
const BroadcastDelivery = require('../models/BroadcastDelivery');
const BroadcastAttachment = require('../models/BroadcastAttachment');
const Investor = require('../models/Investor');
const Lead = require('../models/Lead');
const svc = require('../services/broadcasts');
const { sanitizeBroadcastHtml, htmlToText, renderBroadcastHtml, mergeHtml } = require('../utils/broadcastEmail');
const { classifySesError, sesBatchSender } = require('../utils/sesSender');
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
    Array.from({ length: n }, (_, i) => ({ firstName: `F${i}`, lastName: 'L', email: `lead${i}@acme.in`, company: 'Co', ...extra })),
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

// Synthetic errors shaped like the SDK's (name, message, $metadata.httpStatusCode).
const sesErr = (name, message = '', status, extra = {}) => Object.assign(new Error(message), { name, ...(status ? { $metadata: { httpStatusCode: status } } : {}), ...extra });
const MAIL = { from: 'Flare <marketing@flaretechnologies.in>', to: ['lead@acme.in'] };

test('SES error classification', () => {
  const k = (e, email = MAIL) => classifySesError(e, email);
  // quota
  assert.equal(k(sesErr('Throttling', 'Daily message quota exceeded.', 400)).kind, 'quota');
  assert.equal(k(sesErr('LimitExceededException', 'Sending quota exceeded', 400)).kind, 'quota');
  // rate
  for (const n of ['TooManyRequestsException', 'ThrottlingException', 'Throttling']) assert.equal(k(sesErr(n, 'slow down', 400)).kind, 'rate', n);
  assert.equal(k(sesErr('Whatever', 'x', 429)).kind, 'rate');
  assert.equal(k(sesErr('Throttling', 'Maximum sending rate exceeded.', 400)).kind, 'rate');
  // fatal: setup problems
  for (const n of ['AccountSuspendedException', 'SendingPausedException', 'MailFromDomainNotVerifiedException', 'NotFoundException', 'AccessDeniedException', 'UnrecognizedClientException']) {
    assert.equal(k(sesErr(n, 'no', 400)).kind, 'fatal', n);
  }
  const creds = k(sesErr('CredentialsProviderError', 'Could not load credentials from any providers'));
  assert.equal(creds.kind, 'fatal');
  assert.match(creds.message, /instance role|IAM role/i);
  assert.match(creds.message, /hop limit/i);
  assert.equal(k(new Error('Could not load credentials from any providers')).kind, 'fatal');
  assert.equal(k(sesErr('MessageRejected', 'Email address is not verified. The following identities failed the check in region AP-SOUTHEAST-2: marketing@flaretechnologies.in', 400)).kind, 'fatal');
  assert.equal(k(sesErr('MessageRejected', 'Email address is not verified. The following identities failed the check in region AP-SOUTHEAST-2: marketing@flaretechnologies.in, lead@acme.in', 400)).kind, 'fatal');
  assert.equal(k(sesErr('MessageRejected', 'Domain flaretechnologies.in is not verified', 400)).kind, 'fatal');
  assert.equal(k(sesErr('MessageRejected', 'Email address is not verified.', 400)).kind, 'fatal'); // unknown identity: stop and tell
  assert.equal(k(sesErr('ConflictException', 'x', 409)).kind, 'fatal');
  // per-recipient
  const sandbox = k(sesErr('MessageRejected', 'Email address is not verified. The following identities failed the check in region AP-SOUTHEAST-2: lead@acme.in', 400));
  assert.deepEqual([sandbox.kind, sandbox.perRecipient], ['rejected', true]);
  assert.equal(k(sesErr('BadRequestException', 'Illegal address', 400)).perRecipient, true);
  assert.equal(k(sesErr('BadRequestException', "Missing final '@domain'", 400)).perRecipient, true);
  assert.equal(k(sesErr('BadRequestException', 'Configuration set does not exist', 400)).kind, 'fatal');
  // transient
  assert.equal(k(sesErr('InternalFailure', 'x', 500)).kind, 'transient');
  assert.equal(k(sesErr('ServiceUnavailable', 'x', 503)).kind, 'transient');
  assert.equal(k(sesErr('TimeoutError', 'socket timeout')).kind, 'transient');
  for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND']) assert.equal(k(sesErr('Error', code, undefined, { code })).kind, 'transient', code);
  assert.equal(k(new Error('something odd')).kind, 'transient');
  // messages are truncated
  assert.equal(k(sesErr('InternalFailure', 'x'.repeat(1000), 500)).message.length, 300);
});

// ---- audience --------------------------------------------------------------------------------
test('audience: active only, invalid skipped, duplicates collapsed case-insensitively', async () => {
  await Lead.insertMany([
    { firstName: 'A', lastName: 'x', email: 'a@acme.in', company: 'c' },
    { firstName: 'B', lastName: 'x', email: 'A@Acme.in', company: 'c' },
    { firstName: 'C', lastName: 'x', email: 'c@acme.in', company: 'c', isActive: false },
    { firstName: 'D', lastName: 'x', email: 'not-an-email', company: 'c' }
  ], { ordered: false }).catch(() => {}); // the schema's own email regex may reject some rows
  await Lead.collection.insertOne({ firstName: 'D', lastName: 'x', email: 'broken', company: 'c', isActive: true });
  const { recipients, skippedInvalid, duplicates } = await svc.resolveAudience();
  assert.deepEqual(recipients.map((r) => r.email), ['a@acme.in']);
  assert.equal(duplicates, 1);
  assert.equal(skippedInvalid, 1);
});

// ---- sending ---------------------------------------------------------------------------------
test('broadcast now: batches of 25, correct sender, merged names, counters', async () => {
  await addLeads(60);
  const b = await draft();
  const sender = fakeSender();
  const done = await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.deepEqual(sender.calls.map((c) => c.emails.length), [25, 25, 10]);
  assert.equal(sender.calls[0].emails[0].from, 'Flare Test <marketing@flaretechnologies.in>');
  assert.equal(sender.calls[0].emails[0].subject, 'Hello F0');
  assert.match(sender.calls[0].emails[0].html, /Hi F0,/);
  assert.equal(done.status, 'sent');
  assert.equal(done.sentCount, 60);
  assert.equal(done.recipientCount, 60);
  assert.equal(await BroadcastDelivery.countDocuments({ status: 'sent' }), 60);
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
  await addLeads(1, { email: 'late@acme.in' }).catch(() => {});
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
  assert.equal(sender.calls[0].emails[0].from, 'Flare Test <news@acme.in>');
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
  assert.deepEqual(second.calls[0].emails.map((e) => e.to[0]), ['lead1@acme.in']);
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

// ---- partial progress: the sender stopped part-way through a chunk ---------------------------
// What the sender really emailed: for a partial result only `done.handled` (minus rejections), otherwise everyone it accepted.
const actuallySent = async (sender) => {
  const out = [];
  for (let n = 0; n < sender.calls.length; n++) {
    const { emails } = sender.calls[n];
    const res = sender.results[n];
    const rejected = new Set(((res.done || res).rejected || []).map((r) => r.index));
    const accepted = res.kind === 'ok' ? emails.map((_, i) => i) : (res.done ? res.done.handled : []);
    for (const i of accepted) if (!rejected.has(i)) out.push(emails[i].to[0]);
  }
  return out;
};
const recordingSender = (script) => {
  const inner = fakeSender(script);
  const fn = async (emails, key) => { const r = await inner(emails, key); fn.results.push(r); return r; };
  fn.calls = inner.calls;
  fn.results = [];
  return fn;
};

for (const kind of ['transient', 'quota', 'rate']) {
  test(`partial progress (${kind}): accepted emails are recorded and nobody is emailed twice`, async () => {
    await addLeads(5);
    const b = await draft();
    // SES accepted lead0 and lead2, rejected lead1's address, then stopped before lead3 / lead4.
    const partial = (emails) => ({
      kind, message: 'stopped',
      done: { ids: emails.map((_, i) => (i === 0 || i === 2 ? `ses-${i}` : null)), rejected: [{ index: 1, message: 'Illegal address' }], handled: [0, 1, 2] }
    });
    const sender = recordingSender([partial]);
    const first = await svc.sendNow(admin, b.id, { sender, ...FAST });

    const rows = async () => Object.fromEntries((await BroadcastDelivery.find().lean()).map((d) => [d.email, d]));
    if (kind !== 'rate') {
      // stopped: what SES accepted is recorded, the rest is still pending
      assert.equal(first.status, 'sending');
      const r = await rows();
      assert.deepEqual([r['lead0@acme.in'].status, r['lead0@acme.in'].providerId], ['sent', 'ses-0']);
      assert.deepEqual([r['lead2@acme.in'].status, r['lead2@acme.in'].providerId], ['sent', 'ses-2']);
      assert.equal(r['lead1@acme.in'].status, 'failed');
      assert.equal(r['lead3@acme.in'].status, 'pending');
      assert.equal(r['lead4@acme.in'].status, 'pending');
      assert.equal(first.sentCount, 2);
      assert.equal(first.failedCount, 1);
      await svc.processDue({ sender, ...FAST }); // the scheduler resumes
    }

    const final = await svc.get(b.id);
    assert.equal(final.status, 'sent');
    assert.equal(final.sentCount, 4);
    assert.equal(final.failedCount, 1);
    assert.deepEqual(sender.calls[1].emails.map((e) => e.to[0]), ['lead3@acme.in', 'lead4@acme.in']); // only what was not sent
    const sent = await actuallySent(sender);
    assert.deepEqual([...sent].sort(), ['lead0@acme.in', 'lead2@acme.in', 'lead3@acme.in', 'lead4@acme.in']);
    assert.equal(new Set(sent).size, sent.length); // no duplicates
    assert.equal((await rows())['lead3@acme.in'].providerId, 'id-2-0');
  });
}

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

test('attachments: validated by real content, stored, sent with each email in normal chunks, cleaned up on delete', async () => {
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
  assert.equal(sender.calls.length, 1); // one chunk, no separate attachment path
  assert.equal(sender.calls[0].emails.length, 2);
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

// ---- sesBatchSender with a fake SES client ---------------------------------------------------
async function withSesEnv(fn) {
  const keys = ['SES_REGION', 'SES_CONFIGURATION_SET', 'SES_SEND_RATE'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { SES_REGION: 'ap-southeast-2', SES_CONFIGURATION_SET: 'test-set', SES_SEND_RATE: '50' });
  try { await fn(); } finally { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}
const mails = (n) => Array.from({ length: n }, (_, i) => ({ from: 'Flare <marketing@flaretechnologies.in>', to: [`r${i}@acme.in`], subject: 'S', html: '<p>x</p>', text: 'x' }));
const noSleep = async () => {};
// fake client: `behave(to)` returns a MessageId or throws; replies arrive in a scrambled order
const fakeClient = (behave) => {
  const sent = [];
  return {
    sent,
    async send(cmd) {
      const to = cmd.input.Destination.ToAddresses[0];
      sent.push(to);
      const out = behave(to);
      await new Promise((r) => setTimeout(r, (to.charCodeAt(1) * 7) % 15 + 5));
      return { MessageId: out };
    }
  };
};

test('sesBatchSender: not configured is fatal and sends nothing', async () => {
  for (const k of ['SES_REGION', 'SES_CONFIGURATION_SET']) delete process.env[k];
  const client = fakeClient(() => 'x');
  const res = await sesBatchSender(mails(2), 'key', { client, sleep: noSleep });
  assert.equal(res.kind, 'fatal');
  assert.match(res.message, /not configured/);
  assert.equal(client.sent.length, 0);
});

test('sesBatchSender: ids keep the order of the emails; a bad recipient becomes rejected[index]', async () => {
  await withSesEnv(async () => {
    const client = fakeClient((to) => {
      if (to === 'r3@acme.in') throw sesErr('MessageRejected', 'Email address is not verified. The following identities failed the check in region AP-SOUTHEAST-2: r3@acme.in', 400);
      return `m-${to}`;
    });
    const res = await sesBatchSender(mails(8), 'bc-key', { client, sleep: noSleep });
    assert.equal(res.kind, 'ok');
    assert.deepEqual(res.ids, mails(8).map((m, i) => (i === 3 ? null : `m-${m.to[0]}`)));
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].index, 3);
    assert.equal(client.sent.length, 8);
    assert.equal(new Set(client.sent).size, 8);
  });
});

test('sesBatchSender: the first fatal error stops sending and reports what SES already accepted', async () => {
  await withSesEnv(async () => {
    const client = {
      sent: [],
      async send(cmd) {
        const to = cmd.input.Destination.ToAddresses[0];
        this.sent.push(to);
        if (to === 'r0@acme.in') throw sesErr('AccountSuspendedException', 'Account suspended', 400);
        await new Promise((r) => setTimeout(r, 20)); // the others are still in flight when r0 fails
        return { MessageId: `m-${to}` };
      }
    };
    const res = await sesBatchSender(mails(12), 'k', { client, sleep: noSleep });
    assert.equal(res.kind, 'fatal');
    assert.equal(res.message, 'Account suspended');
    // up to 5 workers had started; nothing after the failure was sent
    assert.deepEqual([...client.sent].sort(), ['r0@acme.in', 'r1@acme.in', 'r2@acme.in', 'r3@acme.in', 'r4@acme.in']);
    assert.deepEqual(res.done.handled, [1, 2, 3, 4]); // in-flight sends that SES accepted are reported
    assert.deepEqual(res.done.ids.slice(0, 6), [null, 'm-r1@acme.in', 'm-r2@acme.in', 'm-r3@acme.in', 'm-r4@acme.in', null]);
    assert.deepEqual(res.done.rejected, []);
  });
});

test('sesBatchSender: a transient error mid-chunk reports partial progress', async () => {
  await withSesEnv(async () => {
    process.env.SES_SEND_RATE = '1'; // one worker: strictly in order
    const client = fakeClient((to) => {
      if (to === 'r2@acme.in') throw sesErr('InternalFailure', 'try later', 500);
      if (to === 'r1@acme.in') throw sesErr('BadRequestException', 'Illegal address', 400);
      return `m-${to}`;
    });
    const res = await sesBatchSender(mails(5), 'k', { client, sleep: noSleep });
    assert.equal(res.kind, 'transient');
    assert.deepEqual(client.sent, ['r0@acme.in', 'r1@acme.in', 'r2@acme.in']);
    assert.deepEqual(res.done.handled, [0, 1]);
    assert.deepEqual(res.done.ids, ['m-r0@acme.in', null, null, null, null]);
    assert.deepEqual(res.done.rejected, [{ index: 1, message: 'Illegal address' }]);
  });
});

test('in-app scheduler: on in production, off in tests/dev unless asked, and importing it starts nothing', () => {
  const scheduler = require('../services/broadcastScheduler');
  assert.equal(scheduler.enabled({ NODE_ENV: 'production' }), true);
  assert.equal(scheduler.enabled({ NODE_ENV: 'production', BROADCAST_SCHEDULER: 'off' }), false);
  assert.equal(scheduler.enabled({ NODE_ENV: 'test' }), false);
  assert.equal(scheduler.enabled({ NODE_ENV: 'development' }), false);
  assert.equal(scheduler.enabled({ NODE_ENV: 'development', BROADCAST_SCHEDULER: 'on' }), true);
  assert.equal(scheduler.start(), false); // NODE_ENV is not production here
});

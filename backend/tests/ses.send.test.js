// Amazon SES sending: request mapping, the send seam, and "unconfigured means no network, no throw".
// Run with: npm test   (offline: SES is never reached; a fake client is injected or the SDK's send is trapped)
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');

const SES_KEYS = ['SES_REGION', 'SES_CONFIGURATION_SET', 'SES_SEND_RATE'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(SES_KEYS.map((k) => [k, process.env[k]]));
  for (const k of SES_KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of SES_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});
const configure = () => Object.assign(process.env, { SES_REGION: 'ap-southeast-2', SES_CONFIGURATION_SET: 'flare-test' });

// Fresh copies of the modules, loaded with whatever env the test has set.
function load() {
  for (const m of ['../utils/sesSender', '../utils/emailService']) delete require.cache[require.resolve(m)];
  return { ses: require('../utils/sesSender'), emailService: require('../utils/emailService') };
}

// Fails the test if the SDK tries to send or anything opens a socket while `fn` runs.
async function trapNetwork(fn) {
  const origSend = SESv2Client.prototype.send;
  const origConnect = net.Socket.prototype.connect;
  const attempts = [];
  SESv2Client.prototype.send = function () { attempts.push('ses.send'); return Promise.reject(new Error('network blocked')); };
  net.Socket.prototype.connect = function () { attempts.push('socket'); throw new Error('network blocked'); };
  try { await fn(); } finally {
    SESv2Client.prototype.send = origSend;
    net.Socket.prototype.connect = origConnect;
  }
  return attempts;
}

test('importing sesSender and emailService with no SES env has no side effects', async () => {
  let mods;
  const attempts = await trapNetwork(async () => { mods = load(); });
  assert.deepEqual(attempts, []);
  assert.equal(mods.ses.isConfigured(), false);
  assert.equal(typeof mods.emailService.sendEmail, 'function');
});

test('isConfigured needs both SES_REGION and SES_CONFIGURATION_SET', () => {
  const { ses } = load();
  process.env.SES_REGION = 'ap-southeast-2';
  assert.equal(ses.isConfigured(), false);
  process.env.SES_CONFIGURATION_SET = '  ';
  assert.equal(ses.isConfigured(), false);
  process.env.SES_CONFIGURATION_SET = 'flare-test';
  assert.equal(ses.isConfigured(), true);
});

test('buildSendInput: addresses as string or array, CR/LF stripped, UTF-8, configuration set always present', () => {
  configure();
  const { ses } = load();
  const one = ses.buildSendInput({ from: 'Flare <noreply@flare.in>', to: 'a@x.com', cc: 'c@x.com', bcc: 'b@x.com', replyTo: 'r@x.com', subject: 'Hi', html: '<p>x</p>', text: 'x' });
  assert.deepEqual(one, {
    FromEmailAddress: 'Flare <noreply@flare.in>',
    Destination: { ToAddresses: ['a@x.com'], CcAddresses: ['c@x.com'], BccAddresses: ['b@x.com'] },
    ReplyToAddresses: ['r@x.com'],
    ConfigurationSetName: 'flare-test',
    Content: { Simple: { Subject: { Data: 'Hi', Charset: 'UTF-8' }, Body: { Html: { Data: '<p>x</p>', Charset: 'UTF-8' }, Text: { Data: 'x', Charset: 'UTF-8' } } } }
  });

  const many = ses.buildSendInput({ from: 'n@flare.in', to: ['a@x.com', 'b@x.com'], cc: ['c@x.com'], bcc: [], replyTo: ['r1@x.com', 'r2@x.com'], subject: 's', text: 't' });
  assert.deepEqual(many.Destination, { ToAddresses: ['a@x.com', 'b@x.com'], CcAddresses: ['c@x.com'] });
  assert.deepEqual(many.ReplyToAddresses, ['r1@x.com', 'r2@x.com']);
  assert.equal(many.Content.Simple.Body.Html, undefined);
  assert.equal(many.ConfigurationSetName, 'flare-test');

  const minimal = ses.buildSendInput({ from: 'n@flare.in', to: 'a@x.com', subject: 's', html: 'h' });
  assert.equal(minimal.ConfigurationSetName, 'flare-test');
  assert.equal(minimal.ReplyToAddresses, undefined);
  assert.equal(minimal.Destination.CcAddresses, undefined);

  const injected = ses.buildSendInput({ from: 'n@flare.in\r\nBcc: evil@x.com', to: 'a@x.com\nBcc: e@x.com', replyTo: 'r@x.com\r\nX: y', subject: 'Hello\r\nBcc: evil@x.com', text: 'line1\nline2' });
  assert.ok(!/[\r\n]/.test(injected.FromEmailAddress));
  assert.ok(!/[\r\n]/.test(injected.Content.Simple.Subject.Data));
  assert.ok(!/[\r\n]/.test(injected.Destination.ToAddresses[0]));
  assert.ok(!/[\r\n]/.test(injected.ReplyToAddresses[0]));
  assert.equal(injected.Content.Simple.Body.Text.Data, 'line1\nline2'); // bodies keep their line breaks

  const utf = ses.buildSendInput({ from: 'n@flare.in', to: 'a@x.com', subject: 'Résumé ✓ नमस्ते', html: '<p>é</p>' });
  assert.deepEqual(utf.Content.Simple.Subject, { Data: 'Résumé ✓ नमस्ते', Charset: 'UTF-8' });
});

test('buildSendInput: attachments map to the SES attachment shape', () => {
  configure();
  const { ses } = load();
  const pdf = Buffer.from('%PDF-1.4\n\x00\xff binary');
  const input = ses.buildSendInput({
    from: 'n@flare.in', to: 'a@x.com', subject: 's', text: 't',
    attachments: [
      { filename: 'report.pdf', content: pdf, contentType: 'application/pdf' },
      { filename: 'invite\r\n.ics', content: 'BEGIN:VCALENDAR', contentType: 'text/calendar; charset=utf-8; method=REQUEST' }
    ]
  });
  const [a, b] = input.Content.Simple.Attachments;
  assert.equal(a.FileName, 'report.pdf');
  assert.ok(Buffer.isBuffer(a.RawContent) && a.RawContent.equals(pdf));
  assert.equal(a.ContentType, 'application/pdf');
  assert.equal(a.ContentDisposition, 'ATTACHMENT');
  assert.equal(a.ContentTransferEncoding, 'BASE64');
  assert.ok(!/[\r\n]/.test(b.FileName));
  assert.equal(b.RawContent.toString('utf8'), 'BEGIN:VCALENDAR');
  assert.equal(b.ContentType, 'text/calendar; charset=utf-8; method=REQUEST');
});

test('sendOne: sends one SendEmailCommand through the injected client and returns the MessageId', async () => {
  configure();
  const { ses } = load();
  const seen = [];
  const client = { send: async (cmd) => { seen.push(cmd); return { MessageId: 'ses-123' } } };
  assert.deepEqual(await ses.sendOne({ from: 'n@flare.in', to: 'a@x.com', subject: 's', text: 't' }, { client }), { id: 'ses-123' });
  assert.ok(seen[0] instanceof SendEmailCommand);
  assert.equal(seen[0].input.ConfigurationSetName, 'flare-test');

  const failing = { send: async () => { throw Object.assign(new Error('Account suspended'), { name: 'AccountSuspendedException' }); } };
  await assert.rejects(ses.sendOne({ from: 'n@flare.in', to: 'a@x.com', subject: 's', text: 't' }, { client: failing }), { name: 'AccountSuspendedException' });
});

test('sendEmail without SES settings: returns an error, does not throw, makes no network call', async () => {
  const { emailService } = load();
  let result;
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const attempts = await trapNetwork(async () => {
      result = await emailService.sendEmail({ to: 'a@x.com', subject: 's', html: '<p>x</p>', text: 'x', attachments: [{ filename: 'a.txt', content: Buffer.from('a') }] });
      await emailService.sendEmail({ to: 'b@x.com', subject: 's', text: 'x' });
    });
    assert.deepEqual(attempts, []);
  } finally {
    console.warn = origWarn;
  }
  assert.deepEqual(result, { success: false, error: 'Email sending is not configured (SES_REGION / SES_CONFIGURATION_SET)' });
  assert.equal(warnings.length, 1); // warned once per process, not per email
  assert.match(warnings[0], /not configured/);
  assert.ok(!/@x\.com/.test(warnings[0])); // no recipient in the log line
});

test('sendEmail with SES configured: success carries the MessageId; failures are returned, not thrown', async () => {
  configure();
  const { emailService } = load();
  const origSend = SESv2Client.prototype.send;
  const inputs = [];
  try {
    SESv2Client.prototype.send = async function (cmd) { inputs.push(cmd.input); return { MessageId: 'ses-abc' }; };
    const ok = await emailService.sendEmail({ to: 'a@x.com', subject: 'Hi', html: '<p>x</p>', text: 'x', replyTo: 'r@x.com' });
    assert.deepEqual(ok, { success: true, messageId: 'ses-abc' });
    assert.deepEqual(inputs[0].ReplyToAddresses, ['r@x.com']);

    SESv2Client.prototype.send = async function () { throw Object.assign(new Error('Could not load credentials from any providers'), { name: 'CredentialsProviderError' }); };
    const bad = await emailService.sendEmail({ to: 'a@x.com', subject: 'Hi', text: 'x' });
    assert.equal(bad.success, false);
    assert.match(bad.error, /hop limit/);
  } finally {
    SESv2Client.prototype.send = origSend;
  }
});

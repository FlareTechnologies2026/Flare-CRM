// Morning lead emails: owner digests, the CEO summary, claims and retries, the cron endpoint and the recipient setting.
// In-memory MongoDB, with the sender stubbed (nothing is emailed). Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll } = fx;
const Lead = require('../models/Lead');
const Settings = require('../models/Settings');
const DigestRun = require('../models/DigestRun');
const digests = require('../services/leadDigests');
const { renderCeoSummary } = require('../utils/leadDigestEmail');
const { addDays } = require('../utils/istDate');

const NOW = new Date('2026-10-22T04:00:00Z'); // 09:30 IST on 22 Oct 2026
const TODAY = '2026-10-22';
const YESTERDAY_NOON = new Date('2026-10-21T06:30:00Z');

let mongod;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await DigestRun.init(); // the unique index must exist before any claim
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/cron', require('../routes/cron'));
  app.use('/api/admin', require('../routes/admin'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await clearAll();
  await Promise.all([DigestRun.deleteMany({}), Settings.deleteMany({})]);
  delete process.env.CRON_SECRET;
});

const emailer = (fail = () => false) => {
  const sent = [];
  const send = async (msg) => {
    if (fail(msg)) return { success: false, error: 'provider said no' };
    sent.push(msg);
    return { success: true };
  };
  return { sent, send };
};
const run = (opts = {}, now = NOW) => digests.runLeadDigests({ now, pause: async () => {}, pauseMs: 0, ...opts });
let n = 0;
const lead = (over = {}) => mkLead({ email: `d${++n}@acme.in`, ...over });
const setFields = (l, fields) => Lead.collection.updateOne({ _id: l._id }, { $set: fields });
const toCeo = (sent) => sent.filter((m) => m.to === 'ceo@flaretechnologies.in');
const toOwner = (sent, email) => sent.filter((m) => m.to === email);

test('not before 09:00 IST, not after 12:00 IST', async () => {
  const { sent, send } = emailer();
  await lead({ nextFollowUpDate: '2026-10-01' });
  assert.deepEqual(await run({ send }, new Date('2026-10-22T03:29:00Z')), { status: 'too_early' }); // 08:59 IST
  assert.deepEqual(await run({ send }, new Date('2026-10-22T06:31:00Z')), { status: 'too_late' }); // 12:01 IST
  assert.equal(sent.length, 0);
  assert.equal((await run({ send }, new Date('2026-10-22T03:30:00Z'))).status, 'ran'); // 09:00 IST
  assert.equal((await run({ send }, new Date('2026-10-22T06:30:00Z'))).status, 'ran'); // 12:00 IST
});

test('owner digest: sections, order, subject, days overdue, and only for open leads', async () => {
  const ann = await mkUser('ann@x.com', { firstName: 'Ann' });
  const { sent, send } = emailer();
  await lead({ assignedTo: ann._id, firstName: 'Old', lastName: 'Lead', nextFollowUpDate: '2026-10-17', stage: 'proposal_sent', proposal: { amount: 2, currency: 'USD', date: '2026-10-01' } });
  await lead({ assignedTo: ann._id, firstName: 'Older', lastName: 'Lead', nextFollowUpDate: '2026-10-10' });
  await lead({ assignedTo: ann._id, firstName: 'Today', lastName: 'Lead', nextFollowUpDate: TODAY });
  await lead({ assignedTo: ann._id, firstName: 'Nodate', lastName: 'Lead' });
  await lead({ assignedTo: ann._id, firstName: 'Future', lastName: 'Lead', nextFollowUpDate: '2026-11-30' });
  await lead({ assignedTo: ann._id, firstName: 'Lost', lastName: 'Lead', stage: 'lost', nextFollowUpDate: '2026-10-01' });
  const legacy = await lead({ assignedTo: ann._id, firstName: 'Legacy', lastName: 'Lead', nextFollowUpDate: '2026-10-20' });
  await setFields(legacy, { stage: 'qualified' }); // legacy names are open stages

  const res = await run({ send });
  assert.equal(res.owners.sent, 1);
  const [mail] = toOwner(sent, 'ann@x.com');
  assert.equal(mail.subject, 'Your leads for 22 Oct: 1 due today, 3 overdue, 1 need a date');
  const { text, html } = mail;
  assert.ok(text.indexOf('Due today (1)') < text.indexOf('Overdue (3)'));
  assert.ok(text.indexOf('Overdue (3)') < text.indexOf('Missing follow-up date (1)'));
  assert.ok(text.indexOf('Older Lead') < text.indexOf('Old Lead') && text.indexOf('Old Lead') < text.indexOf('Legacy Lead'), 'oldest first');
  assert.match(text, /12 days overdue/);
  assert.match(text, /5 days overdue/);
  assert.match(text, /₹179/); // $2 at the default 89.62
  assert.doesNotMatch(text, /Future Lead|Lost Lead/);
  assert.match(html, /\/admin\/leads\/[0-9a-f]{24}/);
  assert.match(html, /<!DOCTYPE html>/);
});

test('owner digest: sections are capped at 25 with a link to the rest', async () => {
  const ann = await mkUser('ann@x.com');
  const { sent, send } = emailer();
  for (let i = 0; i < 30; i += 1) await lead({ assignedTo: ann._id, firstName: `L${i}`, nextFollowUpDate: addDays(TODAY, -(i + 1)) });
  await run({ send });
  const [mail] = toOwner(sent, 'ann@x.com');
  assert.match(mail.text, /Overdue \(30\)/);
  assert.match(mail.text, /and 5 more - open in CRM: .*assignedTo=[0-9a-f]{24}&followUp=overdue/);
  assert.equal((mail.text.match(/days overdue/g) || []).length, 25);
});

test('owner digest: nobody is emailed when there is nothing to say; inactive, service and email-less owners are skipped', async () => {
  const quiet = await mkUser('quiet@x.com');
  const gone = await mkUser('gone@x.com', { isActive: false });
  const svc = await mkUser('svc@x.com', { isServiceAccount: true });
  await lead({ assignedTo: quiet._id, nextFollowUpDate: '2026-12-01' });
  await lead({ assignedTo: gone._id, nextFollowUpDate: '2026-10-01' });
  await lead({ assignedTo: svc._id, nextFollowUpDate: '2026-10-01' });
  const { sent, send } = emailer();
  const res = await run({ send });
  assert.equal(toOwner(sent, 'quiet@x.com').length + toOwner(sent, 'gone@x.com').length + toOwner(sent, 'svc@x.com').length, 0);
  assert.equal(res.owners.sent, 0);
  assert.equal(res.owners.skipped, 2);
});

test('CEO summary: each lead once, in priority order, with a note for the other reasons, grouped by owner', async () => {
  const ann = await mkUser('ann@x.com', { firstName: 'Ann', lastName: 'Aye' });
  const bob = await mkUser('bob@x.com', { firstName: 'Bob', lastName: 'Bee' });
  const { sent, send } = emailer();

  const overdueAndNew = await lead({ assignedTo: ann._id, firstName: 'Both', lastName: 'Overdue', nextFollowUpDate: '2026-10-15' });
  await setFields(overdueAndNew, { createdAt: YESTERDAY_NOON });
  const dueAndChanged = await lead({ assignedTo: bob._id, firstName: 'Due', lastName: 'Changed', nextFollowUpDate: TODAY, stage: 'proposal_sent' });
  await setFields(dueAndChanged, { stageHistory: [{ stage: 'contacted', changedAt: new Date('2026-10-05T05:00:00Z') }, { stage: 'proposal_sent', changedAt: YESTERDAY_NOON }] });
  const changedOnly = await lead({ assignedTo: ann._id, firstName: 'Won', lastName: 'Deal', stage: 'won' });
  await setFields(changedOnly, { stageHistory: [{ stage: 'negotiation', changedAt: new Date('2026-10-05T05:00:00Z') }, { stage: 'won', changedAt: YESTERDAY_NOON }, { stage: 'won', changedAt: new Date(YESTERDAY_NOON.getTime() + 1000) }] }); // duplicate entry
  const newOnly = await lead({ firstName: 'Brand', lastName: 'New', nextFollowUpDate: '2026-11-20' });
  await setFields(newOnly, { createdAt: YESTERDAY_NOON, stageHistory: [{ stage: 'new', changedAt: YESTERDAY_NOON }] });
  await lead({ assignedTo: ann._id, firstName: 'Calm', lastName: 'Lead', nextFollowUpDate: '2026-11-20' });

  await run({ send });
  const [mail] = toCeo(sent);
  assert.equal(mail.subject, 'Flare CRM daily lead summary — 22 Oct 2026');
  const t = mail.text;
  assert.match(t, /2 new · 1 due today · 1 overdue · 2 stage changes/);
  const at = (s) => t.indexOf(s);
  assert.ok(at('Overdue (1)') < at('Due today (1)') && at('Due today (1)') < at('Stage changes yesterday (1)') && at('Stage changes yesterday (1)') < at('New leads yesterday (1)'));
  assert.equal((t.match(/Both Overdue/g) || []).length, 1); // once, though it is also new
  assert.match(t, /Both Overdue[^\n]*\[also new yesterday\]/);
  assert.match(t, /Due Changed[^\n]*\[also changed stage yesterday \(Contacted → Proposal Sent\)\]/);
  assert.match(t, /Contacted → Proposal Sent/);
  assert.match(t, /Negotiation → Won/);
  assert.equal((t.match(/Won Deal/g) || []).length, 1); // duplicate history entries count once
  assert.match(t, /Unassigned\n- Brand New/);
  assert.doesNotMatch(t, /Calm Lead/);
  assert.match(t, /Ann Aye\n- Both Overdue/);
});

test('CEO summary: creation is not a stage change; a quiet day still gets an email; sections are capped', async () => {
  const { sent, send } = emailer();
  await run({ send });
  const [quiet] = toCeo(sent);
  assert.match(quiet.text, /No new leads, nothing due or overdue\./);
  assert.match(quiet.html, /No new leads, nothing due or overdue\./);

  sent.length = 0;
  await DigestRun.deleteMany({});
  const created = await lead({ nextFollowUpDate: '2026-12-01' });
  await setFields(created, { createdAt: YESTERDAY_NOON, stageHistory: [{ stage: 'new', changedAt: YESTERDAY_NOON }] });
  const ann = await mkUser('ann@x.com');
  for (let i = 0; i < 27; i += 1) await lead({ assignedTo: ann._id, nextFollowUpDate: addDays(TODAY, -(i + 1)) });
  await run({ send });
  const [busy] = toCeo(sent);
  assert.match(busy.text, /1 new · 0 due today · 27 overdue · 0 stage changes/);
  assert.match(busy.text, /Overdue \(27\)/);
  assert.match(busy.text, /and 2 more - open in CRM/);
  assert.doesNotMatch(busy.text, /Stage changes yesterday/);
});

test('the emails escape hostile lead names', async () => {
  const ann = await mkUser('ann@x.com');
  const { sent, send } = emailer();
  await lead({ assignedTo: ann._id, firstName: '<script>alert(1)</script>', lastName: '"><img src=x onerror=1>', company: '<b>Evil</b> & Co', nextFollowUpDate: '2026-10-01' });
  await run({ send });
  for (const mail of sent) {
    assert.doesNotMatch(mail.html, /<script>|<img src=x|<b>Evil/);
  }
  assert.match(toOwner(sent, 'ann@x.com')[0].html, /&lt;script&gt;/);

  const direct = renderCeoSummary({
    dateKey: TODAY, crmLink: 'https://x/leads', counts: { new: 0, dueToday: 0, overdue: 1, stageChanges: 0 },
    sections: [{ title: 'Overdue', total: 1, shown: 1, more: 0, moreLink: 'x', groups: [{ owner: '<i>Owner</i>', leads: [{ id: '1', name: '<u>n</u>', company: '', link: 'https://x/leads/1', stage: 'New', daysOverdue: 2, followUpDate: '2026-10-20', alsoNotes: [] }] }] }]
  });
  assert.doesNotMatch(direct.html, /<i>Owner|<u>n/);
});

test('a second run on the same day sends nothing; a failed send is retried; unsent owners are not skipped', async () => {
  const ann = await mkUser('ann@x.com');
  const bob = await mkUser('bob@x.com');
  await lead({ assignedTo: ann._id, nextFollowUpDate: '2026-10-01' });
  await lead({ assignedTo: bob._id, nextFollowUpDate: '2026-10-01' });

  const first = emailer((m) => m.to === 'bob@x.com');
  const r1 = await run({ send: first.send });
  assert.deepEqual([r1.ceo, r1.owners.sent, r1.owners.failed], ['sent', 1, 1]);
  assert.equal(first.sent.length, 2);
  const failedRow = await DigestRun.findOne({ kind: 'owner_digest', status: 'failed' });
  assert.equal(failedRow.error, 'provider said no');

  const second = emailer();
  const r2 = await run({ send: second.send });
  assert.deepEqual(second.sent.map((m) => m.to), ['bob@x.com']); // only the failed one is retried
  assert.deepEqual([r2.ceo, r2.owners.sent, r2.owners.alreadySent], ['already_sent_or_in_progress', 1, 1]);

  const third = emailer();
  await run({ send: third.send });
  assert.equal(third.sent.length, 0);
  assert.equal(await DigestRun.countDocuments({ status: 'sent' }), 3);
});

test('a send that throws is recorded as failed and does not stop the other owners', async () => {
  const ann = await mkUser('ann@x.com');
  const bob = await mkUser('bob@x.com');
  await lead({ assignedTo: ann._id, nextFollowUpDate: '2026-10-01' });
  await lead({ assignedTo: bob._id, nextFollowUpDate: '2026-10-01' });
  const sent = [];
  const send = async (m) => { if (m.to === 'ann@x.com') throw new Error('network down'); sent.push(m.to); return { success: true }; };
  const res = await run({ send });
  assert.deepEqual(res.owners, { sent: 1, failed: 1, skipped: 0, alreadySent: 0 });
  assert.ok(sent.includes('bob@x.com'));
});

test('claims: a stale "sending" row is retaken after 10 minutes, a fresh one is not; two runs at once send once', async () => {
  const ann = await mkUser('ann@x.com');
  await lead({ assignedTo: ann._id, nextFollowUpDate: '2026-10-01' });
  await DigestRun.create({ kind: 'owner_digest', dateKey: TODAY, user: ann._id, status: 'sending', claimedAt: new Date(NOW.getTime() - 60 * 1000) });
  const fresh = emailer();
  await run({ send: fresh.send });
  assert.equal(toOwner(fresh.sent, 'ann@x.com').length, 0);

  await DigestRun.updateOne({ user: ann._id }, { $set: { claimedAt: new Date(NOW.getTime() - 11 * 60 * 1000) } });
  const stale = emailer();
  await run({ send: stale.send });
  assert.equal(toOwner(stale.sent, 'ann@x.com').length, 1);

  await DigestRun.deleteMany({});
  const both = emailer();
  await Promise.all([run({ send: both.send }), run({ send: both.send })]);
  assert.equal(toOwner(both.sent, 'ann@x.com').length, 1);
  assert.equal(toCeo(both.sent).length, 1);
});

test('the CEO recipient comes from the setting, with the agreed address only as the default', async () => {
  const a = emailer();
  await run({ send: a.send });
  assert.equal(a.sent[0].to, 'ceo@flaretechnologies.in');

  await DigestRun.deleteMany({});
  await Settings.create({ key: 'ceo_summary_recipient', value: 'boss@acme.in', category: 'notifications' });
  const b = emailer();
  await run({ send: b.send });
  assert.equal(b.sent[0].to, 'boss@acme.in');

  await DigestRun.deleteMany({});
  await Settings.updateOne({ key: 'ceo_summary_recipient' }, { $set: { value: 'not-an-email' } });
  const c = emailer();
  const res = await run({ send: c.send });
  assert.equal(c.sent.length, 0);
  assert.equal(res.ceo, 'skipped');
});

test('cron endpoint: disabled without a strong secret, 401 for a wrong one, 200 for the right one', async () => {
  const get = (headers) => fetch(`${base}/cron/lead-digests`, { headers });
  assert.equal((await get({})).status, 503); // no secret configured
  process.env.CRON_SECRET = 'short';
  assert.equal((await get({ authorization: 'Bearer short' })).status, 503); // too short counts as missing
  process.env.CRON_SECRET = 'a-long-enough-secret-value';
  assert.equal((await get({})).status, 401);
  assert.equal((await get({ authorization: 'Bearer wrong-secret-of-same-len!' })).status, 401);
  assert.equal((await get({ authorization: 'Bearer a-long-enough-secret-valuX' })).status, 401);
  const ok = await get({ authorization: 'Bearer a-long-enough-secret-value' });
  assert.equal(ok.status, 200);
  assert.ok(['ran', 'too_early', 'too_late'].includes((await ok.json()).status));
});

test('settings: only a superadmin can set the recipient, and it must be a real email', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const manager = await mkUser('m@x.com', { permissions: ['settings.view', 'settings.manage'] });
  const put = (user, body) => fetch(`${base}/admin/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` },
    body: JSON.stringify(body)
  });
  assert.equal((await put(manager, { ceo_summary_recipient: 'x@acme.in' })).status, 403);
  assert.equal((await put(boss, { ceo_summary_recipient: 'nope' })).status, 400);
  assert.equal((await put(boss, { ceo_summary_recipient: '' })).status, 400);
  assert.equal((await put(boss, { ceo_summary_recipient: ' boss@acme.in ' })).status, 200);
  const row = await Settings.findOne({ key: 'ceo_summary_recipient' });
  assert.deepEqual([row.value, row.category], ['boss@acme.in', 'notifications']);
});

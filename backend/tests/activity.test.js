// Lead categories, category-based broadcast targeting, and per-contact email activity.
// Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.FROM_EMAIL = 'news@example.com';
process.env.FROM_NAME = 'Flare Test';
process.env.JWT_SECRET = 'x'.repeat(32);
require('../models'); // register every model (routes populate across collections)

const Broadcast = require('../models/Broadcast');
const BroadcastDelivery = require('../models/BroadcastDelivery');
const Lead = require('../models/Lead');
const Investor = require('../models/Investor');
const User = require('../models/User');
const svc = require('../services/broadcasts');
const rec = require('../services/broadcastRecipients');
const activity = require('../services/emailActivity');
const events = require('../services/sesEvents');
const { schemas } = require('../middleware/validate');
const { LEAD_CATEGORIES } = require('../utils/leadCategories');

let mongod;
const admin = { _id: new mongoose.Types.ObjectId(), role: 'superadmin', permissions: [] };
const FAST = { pauseMs: 0 };
const SENDER = 'ceo@flaretechnologies.in';

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Broadcast.init(), BroadcastDelivery.init(), Lead.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([Broadcast.deleteMany({}), BroadcastDelivery.deleteMany({}), Lead.deleteMany({}), Investor.deleteMany({}), User.deleteMany({})]);
});

// Fake sender. `ids` become the provider message ids (what webhooks refer to).
function fakeSender(script = []) {
  const calls = [];
  const fn = async (emails, key) => {
    calls.push({ emails, key });
    const step = script[calls.length - 1];
    if (step) return typeof step === 'function' ? step(emails) : step;
    return { kind: 'ok', ids: emails.map((e) => `msg-${e.to[0]}-${calls.length}`), rejected: [] };
  };
  fn.calls = calls;
  return fn;
}
const sentTo = (s) => s.calls.flatMap((c) => c.emails.map((e) => e.to[0])).sort();

const lead = (email, category, over = {}) => Lead.create({ firstName: 'Lee', lastName: 'Lead', email, company: 'Co', ...(category ? { category } : {}), ...over });
const investor = (email) => Investor.create({ firstName: 'Ina', lastName: 'Inv', email });
const base = { subject: 'Hello {{first_name}}', preview: 'p', content: '<p>Hi</p>', senderEmail: SENDER };
const mk = (over) => svc.create(admin, { ...base, ...over });
const sendTo = async (over) => {
  const b = await mk(over);
  const sender = fakeSender();
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  return { b, sender };
};

// ---- lead category: validation ------------------------------------------------------------------
test('category is mandatory and limited to the two values (validator)', () => {
  const ok = { firstName: 'A', lastName: 'B', email: 'a@x.com', company: 'Co', phone: '+91 98765 43210', source: 'referral', servicesInterested: ['a'.repeat(24)], expectedCloseDate: '2099-01-01', nextFollowUpDate: '2099-01-01', assignedTo: 'b'.repeat(24) };
  for (const c of LEAD_CATEGORIES) assert.equal(schemas.createLead.validate({ ...ok, category: c }).error, undefined);
  const missing = schemas.createLead.validate(ok);
  assert.match(missing.error.message, /category is required/i);
  for (const bad of ['', 'Custom Development', 'custom-development', 'needs_categorization', 'other', null]) {
    assert.ok(schemas.createLead.validate({ ...ok, category: bad }).error, `rejects ${JSON.stringify(bad)}`);
  }
  // company leads need it too
  const { firstName, lastName, ...companyOk } = ok;
  assert.ok(schemas.createLead.validate({ ...companyOk, entityType: 'company' }).error);
  assert.equal(schemas.createLead.validate({ ...companyOk, entityType: 'company', category: 'general_marketing' }).error, undefined);
  assert.match(schemas.createLead.validate({ ...ok, category: 'nope' }).error.message, /Custom Development, General Marketing or Cosmo/);
  // edits may change it but never clear it or set an unknown value
  assert.equal(schemas.updateLead.validate({ category: 'general_marketing' }).error, undefined);
  assert.ok(schemas.updateLead.validate({ category: 'bogus' }).error);
  assert.ok(schemas.updateLead.validate({ category: '' }).error);
  assert.ok(schemas.bulkLeadCategory.validate({ ids: ['a'.repeat(24)], category: 'nope' }).error);
});

test('the model accepts only valid categories and tolerates legacy leads with none', async () => {
  await assert.rejects(lead('x@x.com', 'bogus'), /category/i);
  const legacy = await lead('old@x.com');
  assert.equal(legacy.category, undefined);
  assert.equal((await Lead.findById(legacy._id)).category, undefined); // nothing is silently defaulted
});

// ---- lead category: broadcast targeting ----------------------------------------------------------
async function seedLeads() {
  const cd1 = await lead('cd1@x.com', 'custom_development', { firstName: 'Cy', lastName: 'One' });
  const cd2 = await lead('cd2@x.com', 'custom_development', { firstName: 'Cy', lastName: 'Two' });
  const gm1 = await lead('gm1@x.com', 'general_marketing', { firstName: 'Gem', lastName: 'One' });
  const gm2 = await lead('gm2@x.com', 'general_marketing', { firstName: 'Gem', lastName: 'Two' });
  const legacy = await lead('legacy@x.com', null, { firstName: 'Old', lastName: 'Lead' });
  const inv = await investor('inv@x.com');
  return { cd1, cd2, gm1, gm2, legacy, inv };
}

test('picker: category filter and counts come from the server; investors are unaffected', async () => {
  await seedLeads();
  const all = await rec.searchRecipients({ kind: 'lead', search: '' });
  assert.equal(all.total, 5);
  assert.deepEqual(all.categoryCounts, { all: 5, custom_development: 2, general_marketing: 2, cosmo: 0, uncategorized: 1 });
  const cd = await rec.searchRecipients({ kind: 'lead', category: 'custom_development' });
  assert.deepEqual(cd.items.map((i) => i.email).sort(), ['cd1@x.com', 'cd2@x.com']);
  assert.ok(cd.items.every((i) => i.category === 'custom_development'));
  const un = await rec.searchRecipients({ kind: 'lead', category: 'uncategorized' });
  assert.deepEqual(un.items.map((i) => [i.email, i.category]), [['legacy@x.com', null]]);
  const search = await rec.searchRecipients({ kind: 'lead', category: 'general_marketing', search: 'gem two' });
  assert.deepEqual(search.items.map((i) => i.email), ['gm2@x.com']);
  const inv = await rec.searchRecipients({ kind: 'investor', category: 'custom_development' }); // ignored for investors
  assert.equal(inv.total, 1);
  assert.equal(inv.items[0].category, null);
  assert.equal(inv.categoryCounts, undefined);
});

test('select-all scope: a category gives exactly that category; the All view never sweeps in unclassified leads', async () => {
  await seedLeads();
  const emails = async (category) => (await rec.matchingRecipients({ kind: 'lead', category })).items.map((i) => i.email).sort();
  assert.deepEqual(await emails('custom_development'), ['cd1@x.com', 'cd2@x.com']);
  assert.deepEqual(await emails('general_marketing'), ['gm1@x.com', 'gm2@x.com']);
  assert.deepEqual(await emails('all'), ['cd1@x.com', 'cd2@x.com', 'gm1@x.com', 'gm2@x.com']); // no legacy@
  assert.deepEqual(await emails(undefined), ['cd1@x.com', 'cd2@x.com', 'gm1@x.com', 'gm2@x.com']);
  assert.deepEqual(await emails('uncategorized'), ['legacy@x.com']); // only when asked for deliberately
});

test('broadcast to Custom Development leads reaches only them; General Marketing only them; both = union', async () => {
  const { cd1, cd2, gm1, gm2 } = await seedLeads();
  const ids = async (category) => (await rec.matchingRecipients({ kind: 'lead', category })).items.map((i) => i.id);

  const a = await sendTo({ leadIds: await ids('custom_development') });
  assert.deepEqual(sentTo(a.sender), ['cd1@x.com', 'cd2@x.com']);

  const b = await sendTo({ leadIds: await ids('general_marketing') });
  assert.deepEqual(sentTo(b.sender), ['gm1@x.com', 'gm2@x.com']);

  const both = await sendTo({ leadIds: [...(await ids('custom_development')), ...(await ids('general_marketing'))] });
  assert.deepEqual(sentTo(both.sender), ['cd1@x.com', 'cd2@x.com', 'gm1@x.com', 'gm2@x.com']);

  // an investor on top stays independent of categories
  const inv = await Investor.findOne();
  const withInv = await sendTo({ leadIds: [String(cd1._id)], investorIds: [String(inv._id)] });
  assert.deepEqual(sentTo(withInv.sender), ['cd1@x.com', 'inv@x.com']);
  void cd2; void gm1; void gm2;
});

test('an unclassified lead is only emailed when chosen explicitly', async () => {
  const { legacy } = await seedLeads();
  const none = await rec.resolveSelection({ leadIds: (await rec.matchingRecipients({ kind: 'lead', category: 'all' })).items.map((i) => i.id) });
  assert.ok(!none.recipients.some((r) => r.email === 'legacy@x.com'));
  const chosen = await rec.resolveSelection({ leadIds: [String(legacy._id)] });
  assert.deepEqual(chosen.recipients.map((r) => r.email), ['legacy@x.com']);
});

// ---- email activity: association ------------------------------------------------------------------
test('an email is attached to the right Lead / Investor, with real sender, recipient, subject and time', async () => {
  const l = await lead('ann@x.com', 'custom_development', { firstName: 'Ann' });
  const other = await lead('other@x.com', 'general_marketing', { firstName: 'Oz' });
  const inv = await investor('ina@x.com');
  const { b } = await sendTo({ leadIds: [String(l._id)], investorIds: [String(inv._id)] });

  const forLead = await activity.listForContact({ kind: 'lead', id: l._id });
  assert.equal(forLead.total, 1);
  const item = forLead.items[0];
  assert.equal(item.subject, 'Hello Ann'); // exactly the subject that was sent
  assert.equal(item.from, SENDER);
  assert.equal(item.to, 'ann@x.com');
  assert.equal(item.broadcast.id, b.id);
  assert.ok(item.at);
  assert.equal(item.status, 'sent');

  assert.equal((await activity.listForContact({ kind: 'investor', id: inv._id })).items[0].to, 'ina@x.com');
  assert.equal((await activity.listForContact({ kind: 'lead', id: other._id })).total, 0); // not attributed by accident
});

test('multiple broadcasts to one contact are separate activities, newest first', async () => {
  const l = await lead('ann@x.com', 'custom_development');
  await sendTo({ subject: 'First', leadIds: [String(l._id)] });
  await new Promise((r) => setTimeout(r, 15));
  await sendTo({ subject: 'Second', leadIds: [String(l._id)] });
  const h = await activity.listForContact({ kind: 'lead', id: l._id });
  assert.deepEqual(h.items.map((i) => i.subject), ['Second', 'First']);
  assert.equal(h.broadcasts.length, 2);
  const only = await activity.listForContact({ kind: 'lead', id: l._id, broadcast: h.items[1].broadcast.id });
  assert.deepEqual(only.items.map((i) => i.subject), ['First']);
});

test('one address that is both a Lead and an Investor: ONE email, shown on BOTH records', async () => {
  const l = await lead('both@x.com', 'general_marketing');
  const inv = await investor('both@x.com');
  const { sender } = await sendTo({ leadIds: [String(l._id)], investorIds: [String(inv._id)] });
  assert.equal(sentTo(sender).length, 1);
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id })).total, 1);
  assert.equal((await activity.listForContact({ kind: 'investor', id: inv._id })).total, 1);
  assert.equal(await BroadcastDelivery.countDocuments(), 1); // not duplicated
});

test('a manually typed address is NOT attributed to a CRM record it merely matches', async () => {
  const l = await lead('match@x.com', 'general_marketing');
  await sendTo({ manualEmails: ['match@x.com'] }); // typed, lead not selected
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id })).total, 0);
});

// ---- email activity: statuses ---------------------------------------------------------------------
test('status: accepted = Sent (not Delivered); failures are Failed; unsent are Queued/Not sent; nothing is invented', async () => {
  const ok = await lead('ok@x.com', 'general_marketing');
  const bad = await lead('bad@x.com', 'general_marketing');
  const b = await mk({ leadIds: [String(ok._id), String(bad._id)] });
  const sender = fakeSender([{ kind: 'ok', ids: ['m-ok', null], rejected: [{ index: 1, message: 'The `to` address is invalid: secret-provider-detail' }] }]);
  await svc.sendNow(admin, b.id, { sender, ...FAST });

  const good = (await activity.listForContact({ kind: 'lead', id: ok._id })).items[0];
  assert.equal(good.status, 'sent');
  assert.equal(good.statusLabel, 'Sent');
  assert.equal(good.confirmed, false); // accepted by the provider, not confirmed delivered

  const failed = (await activity.listForContact({ kind: 'lead', id: bad._id })).items[0];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.confirmed, false);
  assert.match(failed.explanation, /invalid/i);
  assert.ok(!JSON.stringify(failed).includes('secret-provider-detail')); // raw provider text never leaves the server
});

test('a fatal config failure shows "Not sent" for recipients that were never attempted', async () => {
  const l = await lead('a@x.com', 'general_marketing');
  const b = await mk({ leadIds: [String(l._id)] });
  await svc.sendNow(admin, b.id, { sender: fakeSender([{ kind: 'fatal', message: 'Domain not verified' }]), ...FAST });
  const item = (await activity.listForContact({ kind: 'lead', id: l._id })).items[0];
  assert.equal(item.status, 'not_sent');
  assert.ok(!/domain not verified/i.test(JSON.stringify(item)));
});

test('a scheduled broadcast shows as Scheduled until it is sent (and is not shown once sent)', async () => {
  const l = await lead('a@x.com', 'general_marketing');
  const when = new Date(Date.now() + 3_600_000);
  await mk({ leadIds: [String(l._id)], scheduledAt: when });
  const before = (await activity.listForContact({ kind: 'lead', id: l._id })).items;
  assert.deepEqual(before.map((i) => i.status), ['scheduled']);
  await svc.processDue({ sender: fakeSender(), now: () => new Date(when.getTime() + 1000), ...FAST });
  const after = (await activity.listForContact({ kind: 'lead', id: l._id })).items;
  assert.deepEqual(after.map((i) => i.status), ['sent']);
});

test('filters: by status, by date range; pagination', async () => {
  const l = await lead('a@x.com', 'general_marketing');
  for (let i = 0; i < 5; i++) await sendTo({ subject: `S${i}`, leadIds: [String(l._id)] });
  const p1 = await activity.listForContact({ kind: 'lead', id: l._id, limit: 2 });
  assert.equal(p1.items.length, 2);
  assert.equal(p1.total, 5);
  assert.equal(p1.hasMore, true);
  const p3 = await activity.listForContact({ kind: 'lead', id: l._id, limit: 2, page: 3 });
  assert.equal(p3.items.length, 1);
  assert.equal(p3.hasMore, false);
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id, status: 'delivered' })).total, 0);
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id, status: 'sent' })).total, 5);
  const day = new Date().toISOString().slice(0, 10);
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id, from: day, to: day })).total, 5);
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id, from: '2000-01-01', to: '2000-01-02' })).total, 0);
});

test('history from before delivery tracking still shows what was really recorded, with no delivery claim', async () => {
  const l = await lead('old@x.com', 'general_marketing');
  const b = await Broadcast.create({ subject: 'Old news', preview: 'p', content: '<p>x</p>', status: 'sent', fromEmail: 'old@sender.com' });
  // a delivery row exactly as the earlier version wrote it: no source, no events, no deliveryStatus
  await BroadcastDelivery.collection.insertOne({ broadcast: b._id, lead: l._id, email: 'old@x.com', status: 'sent', providerId: 'p1', attemptedAt: new Date('2026-01-02'), createdAt: new Date('2026-01-02'), updatedAt: new Date('2026-01-02') });
  const item = (await activity.listForContact({ kind: 'lead', id: l._id })).items[0];
  assert.equal(item.status, 'sent');
  assert.equal(item.confirmed, false);
  assert.equal(item.subject, 'Old news');
  assert.equal(item.from, 'old@sender.com');
});

// ---- provider events (webhook) -------------------------------------------------------------------------
const evt = (status, providerId, eventId, extra = {}) => ({ eventId, providerId, status, at: new Date(), ...extra });
const apply = (...args) => events.applyDeliveryEvent(evt(...args));

async function oneSentEmail() {
  const l = await lead('ann@x.com', 'general_marketing');
  await sendTo({ leadIds: [String(l._id)] });
  const row = await BroadcastDelivery.findOne();
  return { l, row, providerId: row.providerId };
}

test('a delivered event upgrades Sent -> Delivered; repeated events do not duplicate or change anything', async () => {
  const { l, providerId } = await oneSentEmail();
  assert.equal(await apply('delivered', providerId, 'evt_1'), 'applied');
  assert.equal(await apply('delivered', providerId, 'evt_1'), 'duplicate');
  assert.equal(await apply('delivered', providerId, 'evt_1'), 'duplicate');
  const item = (await activity.listForContact({ kind: 'lead', id: l._id })).items[0];
  assert.equal(item.status, 'delivered');
  assert.equal(item.confirmed, true);
  assert.equal(item.timeline.filter((t) => t.label === 'Delivered').length, 1);
  assert.equal((await BroadcastDelivery.findOne()).events.length, 1);
});

test('events arriving late or out of order never move a status backwards', async () => {
  const { l, providerId } = await oneSentEmail();
  await apply('bounced', providerId, 'e1', { detail: 'Permanent/General' });
  await apply('delayed', providerId, 'e2'); // older-looking event arrives after
  await apply('delivered', providerId, 'e3');
  const item = (await activity.listForContact({ kind: 'lead', id: l._id })).items[0];
  assert.equal(item.status, 'bounced');
  assert.match(item.explanation, /rejected/i);
  assert.equal((await BroadcastDelivery.findOne()).events.length, 3); // all recorded, status stays at the strongest
});

test('delayed then delivered ends Delivered; unknown statuses and unknown emails are ignored, not shown', async () => {
  const { l, providerId } = await oneSentEmail();
  await apply('delayed', providerId, 'a');
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id })).items[0].status, 'delayed');
  await apply('delivered', providerId, 'b');
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id })).items[0].status, 'delivered');
  assert.equal(await apply('opened', providerId, 'c'), 'ignored');
  assert.equal(await apply('delivered', 'not-ours', 'e'), 'unknown-email');
  assert.equal((await activity.listForContact({ kind: 'lead', id: l._id })).items[0].status, 'delivered');
});

test('simultaneous duplicate deliveries of one event record it once', async () => {
  const { providerId } = await oneSentEmail();
  await Promise.all(Array.from({ length: 6 }, () => apply('delivered', providerId, 'same')));
  assert.equal((await BroadcastDelivery.findOne()).events.length, 1);
});

// ---- HTTP: authorization + webhook route -------------------------------------------------------------------
async function withApp(fn) {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const app = express();
  app.use('/api/webhooks', require('../routes/webhooks'));
  app.use(express.json());
  app.use('/api/leads', require('../routes/leads'));
  app.use('/api/investors', require('../routes/investors'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const token = async (role, permissions) => {
    const u = await User.create({ firstName: 'T', lastName: role, email: `${role}${Math.random().toString(36).slice(2, 7)}@t.com`, password: 'secret12', role, permissions });
    return jwt.sign({ id: u._id }, process.env.JWT_SECRET);
  };
  try { await fn({ base, token }); } finally { srv.close(); }
}

test('email-activity endpoints: login required, leads.view required, 404 for unknown records', async () => {
  const l = await lead('a@x.com', 'general_marketing');
  const inv = await investor('i@x.com');
  await sendTo({ leadIds: [String(l._id)], investorIds: [String(inv._id)] });
  await withApp(async ({ base, token }) => {
    const get = (url, t) => fetch(base + url, { headers: t ? { authorization: `Bearer ${t}` } : {} });
    const viewer = await token('fte', ['leads.view']);
    const nobody = await token('fte', ['clients.view']);
    assert.equal((await get(`/leads/${l._id}/email-activity`)).status, 401);
    assert.equal((await get(`/leads/${l._id}/email-activity`, nobody)).status, 403);
    assert.equal((await get(`/investors/${inv._id}/email-activity`, nobody)).status, 403);
    const res = await get(`/leads/${l._id}/email-activity`, viewer);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.items.length, 1);
    assert.deepEqual(Object.keys(body.data.items[0]).sort(), ['at', 'broadcast', 'confirmed', 'explanation', 'from', 'id', 'status', 'statusLabel', 'subject', 'timeline', 'to', 'type']);
    assert.equal((await get(`/investors/${inv._id}/email-activity`, viewer)).status, 200);
    assert.equal((await get(`/leads/${new mongoose.Types.ObjectId()}/email-activity`, viewer)).status, 404);
    assert.equal((await get(`/leads/${l._id}/email-activity?status=bogus`, viewer)).status, 200); // unknown filter values are ignored
  });
});

test('lead endpoints: category required on create, filter by category, bulk-assign needs leads.edit', async () => {
  await withApp(async ({ base, token }) => {
    const editor = await token('fte', ['leads.view', 'leads.create', 'leads.edit']);
    const viewer = await token('fte', ['leads.view']);
    const call = (method, url, t, body) => fetch(base + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: body ? JSON.stringify(body) : undefined });
    const owner = await User.findOne();
    const payload = { firstName: 'A', lastName: 'B', email: 'new@x.com', company: 'Co', phone: '+91 98765 43210', source: 'referral', servicesInterested: [String(new mongoose.Types.ObjectId())], expectedCloseDate: '2099-01-01', nextFollowUpDate: '2099-01-01', assignedTo: String(owner._id) };

    const noCat = await call('POST', '/leads', editor, payload);
    assert.equal(noCat.status, 400);
    assert.equal((await call('POST', '/leads', editor, { ...payload, category: 'nonsense' })).status, 400);
    const created = await call('POST', '/leads', editor, { ...payload, category: 'custom_development' });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).data.category, 'custom_development');
    assert.equal(await Lead.countDocuments(), 1);

    const legacy = await lead('legacy@x.com', null);
    const filtered = async (c) => (await (await call('GET', `/leads?category=${c}`, viewer)).json()).data.map((l) => l.email);
    assert.deepEqual(await filtered('custom_development'), ['new@x.com']);
    assert.deepEqual(await filtered('uncategorized'), ['legacy@x.com']);
    assert.equal((await filtered('general_marketing')).length, 0);

    const bulk = { ids: [String(legacy._id)], category: 'general_marketing' };
    assert.equal((await call('PATCH', '/leads/bulk-category', viewer, bulk)).status, 403);
    assert.equal((await call('PATCH', '/leads/bulk-category', editor, { ...bulk, category: 'x' })).status, 400);
    assert.equal((await call('PATCH', '/leads/bulk-category', editor, bulk)).status, 200);
    assert.equal((await Lead.findById(legacy._id)).category, 'general_marketing');

    // editing keeps the category unless it is deliberately changed
    const id = (await Lead.findOne({ email: 'new@x.com' }))._id;
    assert.equal((await call('PUT', `/leads/${id}`, editor, { phone: '+91 98765 43211' })).status, 200);
    assert.equal((await Lead.findById(id)).category, 'custom_development');
    assert.equal((await call('PUT', `/leads/${id}`, editor, { category: 'general_marketing' })).status, 200);
    assert.equal((await Lead.findById(id)).category, 'general_marketing');
  });
});

// ---- SES webhook (SNS) ---------------------------------------------------------------------------------------
const TOPIC = 'arn:aws:sns:ap-southeast-2:123456789012:flare-ses-events';
const CERT_URL = 'https://sns.ap-southeast-2.amazonaws.com/SimpleNotificationService-test.pem';
const snsKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PUBLIC_PEM = snsKeys.publicKey.export({ type: 'spki', format: 'pem' });
const SIGNED = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type']
};
SIGNED.UnsubscribeConfirmation = SIGNED.SubscriptionConfirmation;

function signSns(msg, { version = '2', key = snsKeys.privateKey } = {}) {
  const out = { SignatureVersion: version, SigningCertURL: CERT_URL, ...msg };
  const str = SIGNED[out.Type].filter((k) => out[k] !== undefined).map((k) => `${k}\n${out[k]}\n`).join('');
  out.Signature = crypto.createSign(version === '1' ? 'RSA-SHA1' : 'RSA-SHA256').update(str).sign(key, 'base64');
  return out;
}
const sesNotification = (eventType, messageId, snsId, extra = {}, opts) => signSns({
  Type: 'Notification', MessageId: snsId, TopicArn: TOPIC, Timestamp: new Date().toISOString(),
  Message: JSON.stringify({ eventType, mail: { messageId, timestamp: new Date().toISOString() }, ...extra })
}, opts);

async function withSnsWebhook(fn) {
  let certFetches = 0;
  events.setCertFetcher(async (url) => { certFetches++; assert.equal(url, CERT_URL); return PUBLIC_PEM; });
  process.env.SES_SNS_TOPIC_ARN = TOPIC;
  try {
    await withApp(async ({ base }) => {
      const post = async (msg, type = msg.Type) => {
        const res = await fetch(`${base}/webhooks/ses`, { method: 'POST', headers: { 'content-type': 'text/plain; charset=UTF-8', 'x-amz-sns-message-type': type }, body: typeof msg === 'string' ? msg : JSON.stringify(msg) });
        return { status: res.status, body: await res.json() };
      };
      await fn({ post, certFetches: () => certFetches });
    });
  } finally {
    delete process.env.SES_SNS_TOPIC_ARN;
    events.setCertFetcher(null);
  }
}

test('SES webhook: 503 without SES_SNS_TOPIC_ARN; wrong topic, type or certificate URL refused before any certificate fetch', async () => {
  const { providerId } = await oneSentEmail();
  await withSnsWebhook(async ({ post, certFetches }) => {
    const good = sesNotification('Delivery', providerId, 'sns-1');
    delete process.env.SES_SNS_TOPIC_ARN;
    assert.equal((await post(good)).status, 503);
    process.env.SES_SNS_TOPIC_ARN = TOPIC;

    assert.equal((await post('not json', 'Notification')).status, 400);
    assert.equal((await post(good, 'SubscriptionConfirmation')).status, 400); // header must match Type
    assert.equal((await post({ ...good, Type: 'Other' }, 'Other')).status, 400);
    assert.equal((await post({ ...good, TopicArn: 'arn:aws:sns:ap-southeast-2:999999999999:evil' })).status, 400);
    for (const url of [
      'http://sns.ap-southeast-2.amazonaws.com/x.pem',
      'https://sns.us-east-1.amazonaws.com/x.pem', // not the topic's region
      'https://evil.example.com/sns.ap-southeast-2.amazonaws.com.pem',
      'https://sns.ap-southeast-2.amazonaws.com.evil.com/x.pem',
      'https://sns.ap-southeast-2.amazonaws.com:8443/x.pem',
      'https://user:pw@sns.ap-southeast-2.amazonaws.com/x.pem',
      'https://sns.ap-southeast-2.amazonaws.com/x.txt',
      'https://169.254.169.254/latest/meta-data.pem'
    ]) {
      assert.equal((await post({ ...good, SigningCertURL: url })).status, 400, url);
    }
    assert.equal(certFetches(), 0);
    assert.equal((await BroadcastDelivery.findOne()).deliveryStatus ?? null, null); // nothing applied
  });
});

test('SES webhook: bad signature, tampered message or unknown signature version is refused', async () => {
  const { providerId } = await oneSentEmail();
  await withSnsWebhook(async ({ post }) => {
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    assert.equal((await post(sesNotification('Delivery', providerId, 'sns-1', {}, { key: other }))).status, 400);
    const good = sesNotification('Delivery', providerId, 'sns-2');
    assert.equal((await post({ ...good, Message: good.Message.replace('Delivery', 'Bounce') })).status, 400);
    assert.equal((await post({ ...good, MessageId: 'sns-3' })).status, 400);
    assert.equal((await post({ ...good, Subject: 'added' })).status, 400);
    assert.equal((await post({ ...good, SignatureVersion: '3' })).status, 400);
    assert.equal((await post({ ...good, Signature: 'AAAA' })).status, 400);
    assert.equal((await BroadcastDelivery.findOne()).deliveryStatus ?? null, null); // nothing applied
  });
});

test('SES webhook: delivery events (signature v1 and v2) apply once, never move backwards, unknown and ignored types answer 200', async () => {
  const { providerId } = await oneSentEmail();
  await withSnsWebhook(async ({ post }) => {
    const statusNow = async () => (await BroadcastDelivery.findOne()).deliveryStatus;

    const delay = sesNotification('DeliveryDelay', providerId, 'sns-1', { deliveryDelay: { delayType: 'MailboxFull', timestamp: new Date().toISOString() } }, { version: '1' });
    assert.deepEqual((await post(delay)).body, { success: true, result: 'applied' });
    assert.equal(await statusNow(), 'delayed');

    const delivered = sesNotification('Delivery', providerId, 'sns-2', { delivery: { timestamp: new Date().toISOString() } });
    assert.equal((await post(delivered)).body.result, 'applied');
    assert.equal((await post(delivered)).body.result, 'duplicate'); // SNS redelivery of the same message
    assert.equal(await statusNow(), 'delivered');

    const complaint = sesNotification('Complaint', providerId, 'sns-3', { complaint: { complaintFeedbackType: 'abuse' } }, { version: '1' });
    assert.equal((await post(complaint)).body.result, 'applied');
    assert.equal(await statusNow(), 'complained');

    const bounce = sesNotification('Bounce', providerId, 'sns-4', { bounce: { bounceType: 'Permanent', bounceSubType: 'General', timestamp: new Date().toISOString() } });
    assert.equal((await post(bounce)).body.result, 'applied');
    assert.equal((await post(sesNotification('Delivery', providerId, 'sns-5'))).body.result, 'applied'); // recorded ...
    assert.equal(await statusNow(), 'bounced'); // ... but a bounce is never overwritten by a later delivery
    const row = await BroadcastDelivery.findOne();
    assert.equal(row.events.length, 5);
    assert.equal(row.events.find((e) => e.eventId === 'sns-4').detail, 'Permanent/General');
    assert.equal(row.events.find((e) => e.eventId === 'sns-1').detail, 'MailboxFull');
    assert.equal(row.events.find((e) => e.eventId === 'sns-3').detail, 'abuse');

    const unknown = await post(sesNotification('Delivery', 'not-ours', 'sns-6'));
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.result, 'unknown-email');
    for (const [i, type] of ['Send', 'Open', 'Click'].entries()) {
      const r = await post(sesNotification(type, providerId, `sns-i${i}`));
      assert.equal(r.status, 200);
      assert.equal(r.body.result, 'ignored');
    }
    const garbage = signSns({ Type: 'Notification', MessageId: 'sns-g', TopicArn: TOPIC, Timestamp: new Date().toISOString(), Message: 'not json' });
    assert.equal((await post(garbage)).status, 200);
    assert.equal((await BroadcastDelivery.findOne()).events.length, 5);
  });
});

test('SES webhook: subscription confirmation is verified, then confirmed with a GET to the SNS host only', async () => {
  await withSnsWebhook(async ({ post }) => {
    const realFetch = globalThis.fetch;
    const confirmed = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://sns.')) { confirmed.push(String(url)); return new Response('<ok/>', { status: 200 }); }
      return realFetch(url, init);
    };
    try {
      const subscribeUrl = 'https://sns.ap-southeast-2.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=t';
      const sub = (over = {}) => signSns({ Type: 'SubscriptionConfirmation', MessageId: 'sub-1', Token: 't', TopicArn: TOPIC, Message: 'confirm', SubscribeURL: subscribeUrl, Timestamp: new Date().toISOString(), ...over });
      const bad = await post(sub({ SubscribeURL: 'https://evil.example.com/?Action=ConfirmSubscription' }));
      assert.equal(bad.status, 400);
      assert.deepEqual(confirmed, []);
      const forged = { ...sub(), Token: 'other' }; // signature no longer matches
      assert.equal((await post(forged)).status, 400);
      assert.deepEqual(confirmed, []);
      const ok = await post(sub());
      assert.equal(ok.status, 200);
      assert.equal(ok.body.result, 'subscribed');
      assert.deepEqual(confirmed, [subscribeUrl]);
      const unsub = await post(signSns({ Type: 'UnsubscribeConfirmation', MessageId: 'u-1', Token: 't', TopicArn: TOPIC, Message: 'bye', SubscribeURL: subscribeUrl, Timestamp: new Date().toISOString() }));
      assert.equal(unsub.status, 200);
      assert.equal(confirmed.length, 1); // unsubscribe confirmations do nothing
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

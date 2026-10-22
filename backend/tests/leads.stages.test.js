// Lead model + stage workflow + create/update rules (step 2 of the leads revamp). In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll } = fx;
const Lead = require('../models/Lead');
const Client = require('../models/Client');
const { todayKey, addDays } = require('../utils/istDate');
const { latestStageEntry } = require('../utils/leadStages');

let mongod;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/leads', require('../routes/leads'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await clearAll(); await Client.deleteMany({}); });

const api = async (method, url, user, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
};

const PERMS = ['leads.view', 'leads.create', 'leads.edit', 'leads.delete', 'clients.create'];
const tomorrow = () => addDays(todayKey(), 1);
const create = (over = {}) => ({
  firstName: 'Ann', lastName: 'Lee', email: 'ann@acme.agency', company: 'Acme', category: 'cosmo',
  phone: '+91 98765 43210', source: 'cold_email', servicesInterested: [String(new mongoose.Types.ObjectId())],
  expectedCloseDate: addDays(todayKey(), 30), nextFollowUpDate: tomorrow(), ...over
});

test('create: required fields, Cosmo, .agency email, one history entry and a lead_created activity', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const ok = await api('POST', '/leads', owner, create({ assignedTo: String(owner._id) }));
  assert.equal(ok.status, 201);
  const lead = await Lead.findById(ok.body.data._id);
  assert.equal(lead.stage, 'new');
  assert.equal(lead.category, 'cosmo');
  assert.equal(lead.stageHistory.length, 1);
  assert.equal(String(lead.stageHistory[0].changedBy), String(owner._id));
  assert.deepEqual(lead.activities.map((a) => a.type), ['lead_created', 'follow_up']);

  const full = create({ assignedTo: String(owner._id) });
  for (const key of ['assignedTo', 'source', 'servicesInterested', 'expectedCloseDate', 'nextFollowUpDate', 'category']) {
    const { [key]: _drop, ...rest } = full;
    assert.equal((await api('POST', '/leads', owner, rest)).status, 400, `missing ${key}`);
  }
  const { phone, ...noPhone } = full;
  assert.equal((await api('POST', '/leads', owner, noPhone)).status, 400); // phone or LinkedIn required
  assert.equal((await api('POST', '/leads', owner, { ...noPhone, linkedinUrl: 'linkedin.com/in/ann' })).status, 201);
  assert.equal((await api('POST', '/leads', owner, { ...noPhone, linkedinUrl: 'https://example.com/ann' })).status, 400);
  assert.equal((await api('POST', '/leads', owner, { ...full, phone: 'n/a' })).status, 400);
  assert.equal((await api('POST', '/leads', owner, { ...full, servicesInterested: [] })).status, 400);
  assert.equal((await api('POST', '/leads', owner, { ...full, source: 'carrier_pigeon' })).status, 400);
  assert.equal((await api('POST', '/leads', owner, { ...full, nextFollowUpDate: addDays(todayKey(), -1) })).status, 400); // past
  assert.equal((await api('POST', '/leads', owner, { ...full, nextFollowUpDate: todayKey() })).status, 201); // today is fine
});

test('create: the owner may be anyone active, never a service account or inactive user', async () => {
  const creator = await mkUser('c@x.com', { permissions: PERMS });
  const other = await mkUser('other@x.com');
  const svc = await mkUser('svc@x.com', { isServiceAccount: true });
  const gone = await mkUser('gone@x.com', { isActive: false });
  assert.equal((await api('POST', '/leads', creator, create({ assignedTo: String(other._id) }))).status, 201);
  assert.equal((await api('POST', '/leads', creator, create({ assignedTo: String(svc._id) }))).status, 400);
  assert.equal((await api('POST', '/leads', creator, create({ assignedTo: String(gone._id) }))).status, 400);
});

test('phone and LinkedIn validation examples', async () => {
  const { createLead } = require('../middleware/validate').schemas;
  const ok = create({ assignedTo: 'a'.repeat(24) });
  for (const phone of ['+91 98765 43210', '022-1234-5678', '(022) 1234 5678']) assert.equal(createLead.validate({ ...ok, phone }).error, undefined, phone);
  for (const phone of ['n/a', 'abc', '123']) assert.ok(createLead.validate({ ...ok, phone }).error, phone);
  const li = createLead.validate({ ...ok, linkedinUrl: 'in.linkedin.com/in/x' });
  assert.equal(li.value.linkedinUrl, 'https://in.linkedin.com/in/x');
});

test('stage history: legacy stage is presented under its new name and saves without a duplicate entry', async () => {
  const lead = await mkLead({ assignedTo: undefined });
  await Lead.collection.updateOne({ _id: lead._id }, { $set: { stage: 'qualified', stageHistory: [{ stage: 'qualified', changedAt: new Date() }] } });
  const loaded = await Lead.findById(lead._id);
  assert.equal(loaded.stage, 'contacted');
  loaded.notes = 'touched';
  await loaded.save();
  const raw = await Lead.collection.findOne({ _id: lead._id });
  assert.equal(raw.stage, 'contacted'); // the save wrote the new name
  assert.equal(raw.stageHistory.length, 1); // no history entry for a silent rename
});

test('stage change writes exactly one history entry, with the actor', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const before = (await Lead.findById(lead._id)).stageHistory.length;
  const res = await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'contacted' });
  assert.equal(res.status, 200);
  const after = await Lead.findById(lead._id);
  assert.equal(after.stageHistory.length, before + 1);
  const entry = latestStageEntry(after.stageHistory, 'contacted');
  assert.equal(String(entry.changedBy), String(owner._id));
  // forwards and backwards between open stages are free
  assert.equal((await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'new' })).status, 200);
  assert.equal((await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'new' })).status, 400); // already there
  assert.equal((await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'qualified' })).status, 400); // legacy name refused
});

test('Proposal Sent needs an amount and date, in the request or already saved', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  assert.equal((await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'proposal_sent' })).status, 400);
  assert.equal((await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'proposal_sent', proposal: { amount: 50000, currency: 'INR', date: addDays(todayKey(), 1) } })).status, 400); // future date
  const ok = await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'proposal_sent', proposal: { amount: 50000, currency: 'USD', date: todayKey() } });
  assert.equal(ok.status, 200);
  const saved = await Lead.findById(lead._id);
  assert.deepEqual([saved.proposal.amount, saved.proposal.currency, saved.proposal.date], [50000, 'USD', todayKey()]);
  // moving away and back keeps the saved proposal, so nothing more is needed
  await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'contacted' });
  assert.equal((await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'proposal_sent' })).status, 200);
});

test('Lost: needs a reason code; Other needs a note of at most 100 characters; reopening needs a follow-up date', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const put = (body) => api('PUT', `/leads/${lead._id}/stage`, owner, body);
  assert.equal((await put({ stage: 'lost' })).status, 400);
  assert.equal((await put({ stage: 'lost', lostReasonCode: 'nope' })).status, 400);
  assert.equal((await put({ stage: 'lost', lostReasonCode: 'other' })).status, 400);
  assert.equal((await put({ stage: 'lost', lostReasonCode: 'other', lostNote: 'x'.repeat(101) })).status, 400);
  assert.equal((await put({ stage: 'lost', lostReasonCode: 'other', lostNote: 'x'.repeat(100) })).status, 200);

  const lost = await Lead.findById(lead._id);
  assert.equal(lost.lostReasonCode, 'other');
  assert.ok(lost.lostAt);
  const entry = latestStageEntry(lost.stageHistory, 'lost');
  assert.deepEqual([entry.reasonCode, entry.note.length], ['other', 100]);
  assert.equal(lost.activities.at(-1).metadata.reasonCode, 'other');

  assert.equal((await put({ stage: 'contacted' })).status, 400); // reopen needs a date
  assert.equal((await put({ stage: 'contacted', nextFollowUpDate: addDays(todayKey(), -1) })).status, 400);
  assert.equal((await put({ stage: 'contacted', nextFollowUpDate: tomorrow() })).status, 200);
  const reopened = await Lead.findById(lead._id);
  assert.equal(reopened.lostReasonCode, undefined);
  assert.equal(reopened.lostAt, undefined);
  assert.equal(reopened.nextFollowUpDate, tomorrow());
  assert.equal(latestStageEntry(reopened.stageHistory, 'lost').reasonCode, 'other'); // history keeps the reason

  // a Lost reason with a code does not need a note
  assert.equal((await put({ stage: 'lost', lostReasonCode: 'no_response' })).status, 200);
});

test('Won keeps the lead, links the client, is idempotent and needs clients.create', async () => {
  const owner = await mkUser('o@x.com', { permissions: ['leads.view', 'leads.edit'] });
  const lead = await mkLead({ assignedTo: owner._id, company: 'Wonco', email: 'w@wonco.in' });
  const denied = await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'won' });
  assert.equal(denied.status, 403);
  assert.match(denied.body.message, /clients\.create/);
  assert.equal((await Lead.findById(lead._id)).stage, 'new');

  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const won = await api('PUT', `/leads/${lead._id}/stage`, boss, { stage: 'won' });
  assert.equal(won.status, 200);
  assert.equal(won.body.converted, true);
  assert.equal(won.body.data.leadDeleted, false);

  const kept = await Lead.findById(lead._id);
  assert.equal(kept.stage, 'won');
  assert.ok(kept.wonDate);
  assert.equal(String(kept.convertedToClient), String(won.body.data.client._id));
  const historyLen = kept.stageHistory.length;

  const again = await api('PUT', `/leads/${lead._id}/stage`, boss, { stage: 'won' });
  assert.equal(again.status, 200);
  assert.equal(String(again.body.data.client._id), String(won.body.data.client._id));
  assert.equal(await Client.countDocuments({ convertedFromLead: lead._id }), 1);
  assert.equal((await Lead.findById(lead._id)).stageHistory.length, historyLen);

  // final: no other stage, not even Lost
  for (const body of [{ stage: 'contacted', nextFollowUpDate: tomorrow() }, { stage: 'lost', lostReasonCode: 'no_response' }]) {
    const r = await api('PUT', `/leads/${lead._id}/stage`, boss, body);
    assert.equal(r.status, 400);
    assert.match(r.body.message, /delete/i);
  }
  // the manual convert endpoint behaves the same
  const conv = await api('POST', `/leads/${lead._id}/convert`, boss);
  assert.equal(conv.status, 200);
  assert.equal(await Lead.countDocuments({ _id: lead._id }), 1);
});

test('default list is open leads only; view and stage filters; legacy names are matched', async () => {
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  await mkLead({ email: 'n@x.com' });
  await mkLead({ email: 'w@x.com', stage: 'won' });
  await mkLead({ email: 'l@x.com', stage: 'lost' });
  const legacy = await mkLead({ email: 'q@x.com' });
  await Lead.collection.updateOne({ _id: legacy._id }, { $set: { stage: 'qualified' } });
  const emails = async (q) => (await api('GET', `/leads?${q}`, viewer)).body.data.map((l) => l.email).sort();
  assert.deepEqual(await emails(''), ['n@x.com', 'q@x.com']);
  assert.deepEqual(await emails('view=won'), ['w@x.com']);
  assert.deepEqual(await emails('view=lost'), ['l@x.com']);
  assert.deepEqual(await emails('view=all'), ['l@x.com', 'n@x.com', 'q@x.com', 'w@x.com']);
  assert.deepEqual(await emails('stage=contacted'), ['q@x.com']);
});

test('update: owner cannot be cleared, contact route kept, past dates only when changed, Cosmo accepted', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id, phone: '+91 98765 43210' });
  const put = (body) => api('PUT', `/leads/${lead._id}`, owner, body);
  assert.equal((await put({ assignedTo: null })).status, 400);
  assert.equal((await put({ assignedTo: '' })).status, 400);
  assert.equal((await put({ servicesInterested: [] })).status, 400);
  assert.equal((await put({ phone: '' })).status, 400); // would leave neither phone nor LinkedIn
  assert.equal((await put({ phone: '', linkedinUrl: 'linkedin.com/in/ann' })).status, 200);
  assert.equal((await put({ category: 'cosmo' })).status, 200);
  assert.equal((await put({ nextFollowUpDate: addDays(todayKey(), -2) })).status, 400);
  // a legacy past value that is not touched does not block other edits
  await Lead.collection.updateOne({ _id: lead._id }, { $set: { nextFollowUpDate: '2020-01-01' } });
  assert.equal((await put({ notes: 'still saves' })).status, 200);
  assert.equal((await put({ nextFollowUpDate: '2020-01-01' })).status, 200); // resubmitting the same value is not a change
});

test('activities: only the five manual types can be logged', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const post = (type) => api('POST', `/leads/${lead._id}/activities`, owner, { type, description: 'x', nextFollowUpDate: '2099-01-01' });
  for (const type of ['note', 'call', 'email', 'whatsapp', 'meeting']) assert.equal((await post(type)).status, 200, type);
  for (const type of ['status_change', 'assignment', 'lead_created', 'proposal', 'follow_up']) assert.equal((await post(type)).status, 400, type);
});

test('score still computes after the model change, and the email regex accepts long endings', async () => {
  const lead = await mkLead({ email: 'x@firm.agency', jobTitle: 'CEO' });
  lead.calculateScore();
  assert.ok(lead.score >= 25);
  await assert.rejects(mkLead({ email: 'not-an-email' }), /valid email/);
});

test('no legacy stage literal outside the stage module in the backend code', () => {
  const fs = require('fs');
  const path = require('path');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return ['node_modules', 'tests', 'dangerous-scripts', 'seeds', 'scripts', 'jobs'].includes(e.name) ? [] : walk(full);
    return e.name.endsWith('.js') ? [full] : [];
  });
  const offenders = walk(path.join(__dirname, '..'))
    .filter((f) => !f.endsWith(path.join('utils', 'leadStages.js')))
    .filter((f) => /['"]qualified['"]|stage:\s*['"]proposal['"]/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, []);
});

test('the stage migration script writes only the stage field and never deletes', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'dangerous-scripts', 'migrate-lead-stages.js'), 'utf8')
    .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const writes = src.match(/\.(updateMany|updateOne|bulkWrite|insertOne|insertMany|deleteMany|deleteOne|drop|replaceOne)\(/g) || [];
  assert.deepEqual([...new Set(writes)].sort(), ['.bulkWrite(', '.updateMany(']);
  assert.match(src, /updateMany\(\{ stage: from \}, \{ \$set: \{ stage: to \} \}\)/);
  assert.doesNotMatch(src, /stageHistory|activities/);
  assert.match(src, /destructive: false/);
  assert.match(src, /--backfill-keys/);
  assert.match(src, /\$set: set/); // key backfill sets only the missing key fields
});

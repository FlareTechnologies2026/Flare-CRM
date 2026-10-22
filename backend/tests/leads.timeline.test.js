// Activity timeline and follow-ups. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll } = fx;
const Lead = require('../models/Lead');
const { todayKey, addDays, isPastKey } = require('../utils/istDate');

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
beforeEach(async () => { await clearAll(); });

const api = async (method, url, user, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
};
const PERMS = ['leads.view', 'leads.edit', 'clients.create'];
const tomorrow = () => addDays(todayKey(), 1);
const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

const setup = async (over = {}) => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id, nextFollowUpDate: tomorrow(), ...over });
  return { owner, lead, post: (body) => api('POST', `/leads/${lead._id}/activities`, owner, body) };
};

test('call, email, WhatsApp and meeting on an open lead need the next follow-up date; a note does not', async () => {
  const { lead, post } = await setup();
  for (const type of ['call', 'email', 'whatsapp', 'meeting']) {
    const res = await post({ type, description: 'x' });
    assert.equal(res.status, 400, type);
    assert.match(res.body.message, /follow-up/i);
  }
  assert.equal((await post({ type: 'note', description: 'just a note' })).status, 200);
  assert.equal((await post({ type: 'call', description: 'rang', nextFollowUpDate: addDays(todayKey(), 5) })).status, 200);

  const saved = await Lead.findById(lead._id);
  assert.equal(saved.nextFollowUpDate, addDays(todayKey(), 5));
  const moved = saved.activities.filter((a) => a.type === 'follow_up');
  assert.match(moved.at(-1).description, /moved from .* to /);
});

test('a past follow-up date is refused; a closed lead needs none', async () => {
  const { post } = await setup();
  assert.equal((await post({ type: 'call', description: 'x', nextFollowUpDate: addDays(todayKey(), -1) })).status, 400);
  assert.equal((await post({ type: 'call', description: 'x', nextFollowUpDate: todayKey() })).status, 200);

  const { post: postLost, lead } = await (async () => {
    const owner = await mkUser('o2@x.com', { permissions: PERMS });
    const l = await mkLead({ assignedTo: owner._id, stage: 'lost', nextFollowUpDate: tomorrow() });
    return { lead: l, post: (b) => api('POST', `/leads/${l._id}/activities`, owner, b) };
  })();
  assert.equal((await postLost({ type: 'call', description: 'late call' })).status, 200);
  // a date sent for a closed lead is ignored, and the stored one is left alone
  await postLost({ type: 'email', description: 'x', nextFollowUpDate: addDays(todayKey(), 9) });
  assert.equal((await Lead.findById(lead._id)).nextFollowUpDate, tomorrow());
});

test('occurredAt may be backdated, never in the future; createdAt records when it was logged', async () => {
  const { lead, post } = await setup();
  const future = new Date(Date.now() + 3600000).toISOString();
  assert.equal((await post({ type: 'note', description: 'x', occurredAt: future })).status, 400);
  const past = hoursAgo(48);
  assert.equal((await post({ type: 'note', description: 'earlier', occurredAt: past })).status, 200);
  const act = (await Lead.findById(lead._id)).activities.find((a) => a.description === 'earlier');
  assert.equal(act.occurredAt.toISOString(), past);
  assert.ok(act.createdAt.getTime() > act.occurredAt.getTime());
  // default is now
  await post({ type: 'note', description: 'now' });
  const now = (await Lead.findById(lead._id)).activities.find((a) => a.description === 'now');
  assert.ok(Math.abs(now.occurredAt.getTime() - Date.now()) < 5000);
});

test('email subject and link are validated; the actor cannot be forged', async () => {
  const { owner, lead, post } = await setup();
  const base = { type: 'email', description: 'sent quote', nextFollowUpDate: tomorrow() };
  assert.equal((await post({ ...base, subject: 'x'.repeat(201) })).status, 400);
  assert.equal((await post({ ...base, link: 'javascript:alert(1)' })).status, 400);
  assert.equal((await post({ ...base, link: 'ftp://x.com/a' })).status, 400);
  assert.equal((await post({ ...base, subject: 'Quote', link: 'https://mail.example.com/t/1', user: String(new mongoose.Types.ObjectId()) })).status, 200);
  const act = (await Lead.findById(lead._id)).activities.find((a) => a.subject === 'Quote');
  assert.equal(act.link, 'https://mail.example.com/t/1');
  assert.equal(String(act.user), String(owner._id));
});

test('editing and deleting: manual entries only, by the owner or a superadmin', async () => {
  const { owner, lead, post } = await setup();
  await post({ type: 'note', description: 'first' });
  await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'contacted' }); // writes a system entry
  const created = await Lead.findById(lead._id);
  const manual = created.activities.find((a) => a.description === 'first');
  const system = created.activities.find((a) => a.type === 'status_change');
  const other = await mkUser('x@x.com', { permissions: PERMS });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const url = (a) => `/leads/${lead._id}/activities/${a._id}`;

  assert.equal((await api('PUT', url(manual), other, { description: 'hack' })).status, 403);
  assert.equal((await api('DELETE', url(manual), other)).status, 403);
  assert.equal((await api('PUT', url(system), owner, { description: 'hack' })).status, 400);
  assert.equal((await api('DELETE', url(system), owner)).status, 400);
  assert.equal((await api('PUT', url(manual), owner, { description: 'edited', type: 'call' })).status, 200);
  assert.equal((await api('PUT', url(manual), owner, { occurredAt: new Date(Date.now() + 3600000).toISOString() })).status, 400);
  assert.equal((await api('PUT', url(manual), owner, { type: 'status_change' })).status, 400);
  const edited = (await Lead.findById(lead._id)).activities.id(manual._id);
  assert.deepEqual([edited.description, edited.type], ['edited', 'call']);
  assert.equal((await api('PUT', `/leads/${lead._id}/activities/${new mongoose.Types.ObjectId()}`, owner, { description: 'x' })).status, 404);

  assert.equal((await api('DELETE', url(manual), boss)).status, 200);
  assert.equal((await Lead.findById(lead._id)).activities.id(manual._id), null);
});

test('follow-up route: owner reschedules, every move is recorded, closed leads refuse', async () => {
  const { owner, lead } = await setup();
  const put = (date) => api('PUT', `/leads/${lead._id}/follow-up`, owner, { nextFollowUpDate: date });
  assert.equal((await put(undefined)).status, 400);
  assert.equal((await put('soon')).status, 400);
  assert.equal((await put(addDays(todayKey(), -1))).status, 400);
  assert.equal((await put(addDays(todayKey(), 7))).status, 200);
  assert.equal((await put(addDays(todayKey(), 7))).status, 200); // same date: no new entry
  const saved = await Lead.findById(lead._id);
  assert.equal(saved.nextFollowUpDate, addDays(todayKey(), 7));
  const entries = saved.activities.filter((a) => a.type === 'follow_up');
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0].metadata.previous, entries[0].metadata.next], [tomorrow(), addDays(todayKey(), 7)]);

  const lost = await mkLead({ assignedTo: owner._id, stage: 'lost' });
  assert.equal((await api('PUT', `/leads/${lost._id}/follow-up`, owner, { nextFollowUpDate: tomorrow() })).status, 400);
});

test('system entries are written for create, stage, assignment, proposal and follow-up', async () => {
  const { owner, lead } = await setup();
  const other = await mkUser('n@x.com', { permissions: PERMS });
  await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'contacted' });
  await api('PUT', `/leads/${lead._id}`, owner, { proposal: { amount: 50000, date: todayKey() } });
  await api('PUT', `/leads/${lead._id}/follow-up`, owner, { nextFollowUpDate: addDays(todayKey(), 3) });
  await api('PUT', `/leads/${lead._id}`, owner, { assignedTo: String(other._id) });
  const types = (await Lead.findById(lead._id)).activities.map((a) => a.type);
  for (const t of ['status_change', 'proposal', 'follow_up', 'assignment']) assert.ok(types.includes(t), t);
});

test('reopening from Lost keeps the date rule and records the follow-up', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id, stage: 'lost' });
  const res = await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'new', nextFollowUpDate: tomorrow() });
  assert.equal(res.status, 200);
  const saved = await Lead.findById(lead._id);
  assert.equal(saved.nextFollowUpDate, tomorrow());
  assert.ok(saved.activities.some((a) => a.type === 'follow_up'));
  assert.equal(isPastKey(saved.nextFollowUpDate), false);
});

test('follow-up state is derived in IST, for open and active leads only', async () => {
  const { followUpState, followUpFilter } = require('../utils/followUp');
  const at2359 = new Date('2026-10-22T18:29:00Z'); // 23:59 IST on 22 Oct
  const at0001 = new Date('2026-10-22T18:31:00Z'); // 00:01 IST on 23 Oct
  const lead = { stage: 'new', isActive: true, nextFollowUpDate: '2026-10-22' };
  assert.deepEqual(followUpState(lead, at2359), { state: 'due_today' });
  assert.deepEqual(followUpState(lead, at0001), { state: 'overdue', daysOverdue: 1 });
  assert.equal(followUpState({ ...lead, nextFollowUpDate: '2026-10-25' }, at0001).state, 'upcoming');
  assert.equal(followUpState({ ...lead, nextFollowUpDate: undefined }, at0001).state, 'missing');
  assert.equal(followUpState({ ...lead, stage: 'qualified', nextFollowUpDate: '2026-10-01' }, at0001).state, 'overdue'); // legacy name is open
  for (const stage of ['won', 'lost']) assert.equal(followUpState({ ...lead, stage, nextFollowUpDate: '2020-01-01' }, at0001).state, 'none');
  assert.equal(followUpState({ ...lead, isActive: false, nextFollowUpDate: '2020-01-01' }, at0001).state, 'none');

  // the Mongo filters agree with the function
  const rows = [
    { n: 1, stage: 'new', nextFollowUpDate: '2026-10-22' },
    { n: 2, stage: 'qualified', nextFollowUpDate: '2026-10-01' },
    { n: 3, stage: 'won', nextFollowUpDate: '2020-01-01' },
    { n: 4, stage: 'lost', nextFollowUpDate: '2020-01-01' },
    { n: 5, stage: 'negotiation' },
    { n: 6, stage: 'new', nextFollowUpDate: '2026-12-01' },
    { n: 7, stage: 'new', nextFollowUpDate: '2020-01-01', isActive: false },
    { n: 8, stage: 'proposal', nextFollowUpDate: '' }
  ].map((r) => ({ isActive: true, ...r }));
  const col = mongoose.connection.collection('followupfixture');
  await col.insertMany(rows.map((r) => ({ ...r })));
  for (const state of ['overdue', 'due_today', 'upcoming', 'missing']) {
    const got = (await col.find(followUpFilter(state, at0001)).toArray()).map((d) => d.n).sort();
    const want = rows.filter((r) => followUpState(r, at0001).state === state).map((r) => r.n).sort();
    assert.deepEqual(got, want, state);
  }
});

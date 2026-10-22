// Proposal (amount, currency, date, PDF), the score and the exchange rate. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll } = fx;
const Client = require('../models/Client');
const Lead = require('../models/Lead');
const Settings = require('../models/Settings');
const StoredFile = require('../models/StoredFile');
const { purgeDeletedFiles } = require('../jobs/purgeDeletedFiles');
const { budgetPoints, timelinePoints, toInr, scoreLead } = require('../utils/leadScore');
const { unwrap, getUsdToInr } = require('../utils/exchangeRate');
const { todayKey, addDays } = require('../utils/istDate');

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
beforeEach(async () => {
  await clearAll();
  await Promise.all([Client.deleteMany({}), StoredFile.deleteMany({}), Settings.deleteMany({})]);
  delete process.env.DOCUMENT_MAX_MB;
});

const token = (user) => jwt.sign({ id: user._id }, process.env.JWT_SECRET);
const api = async (method, url, user, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token(user)}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
};
const pdf = (extra = '') => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n${extra}\ntrailer<<>>\n%%EOF`);
const uploadProposal = async (leadId, user, { buffer = pdf(), name = 'Offer.pdf', type = 'application/pdf' } = {}) => {
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type }), name);
  const res = await fetch(`${base}/leads/${leadId}/proposal/file`, { method: 'POST', headers: { authorization: `Bearer ${token(user)}` }, body: fd });
  return { status: res.status, body: await res.json() };
};
const PERMS = ['leads.view', 'leads.edit', 'clients.create'];

test('budget score tiers at every boundary, in rupees', () => {
  const pts = (amount, currency = 'INR', rate) => budgetPoints({ amount, currency }, rate);
  assert.equal(pts(60000 - 1), 5);
  assert.equal(pts(60000), 10);
  assert.equal(pts(100000 - 1), 10);
  assert.equal(pts(100000), 15);
  assert.equal(pts(150000 - 1), 15);
  assert.equal(pts(150000), 20);
  assert.equal(pts(250000 - 1), 20);
  assert.equal(pts(250000), 25);
  assert.equal(budgetPoints(undefined), 0);
  assert.equal(budgetPoints({ amount: 0, currency: 'INR' }), 0);
  // dollars are converted with the supplied rate
  assert.equal(pts(1000, 'USD', 100), 15); // Rs 1,00,000
  assert.equal(pts(1000, 'USD', 90), 10); // Rs 90,000
  assert.equal(toInr(10, 'USD', 80), 800);
  assert.equal(toInr(10, 'INR', 80), 10);
});

test('timeline score buckets use IST days to the expected close date', () => {
  const now = new Date('2026-10-22T10:00:00Z'); // 22 Oct IST
  assert.equal(timelinePoints('2026-11-21', now), 25); // 30 days
  assert.equal(timelinePoints('2026-11-22', now), 15); // 31 days
  assert.equal(timelinePoints('2027-01-20', now), 15); // 90 days
  assert.equal(timelinePoints('2027-01-21', now), 5); // 91 days
  assert.equal(timelinePoints('2026-10-01', now), 25); // past counts as within 30
  assert.equal(timelinePoints(undefined, now), 0);
  // 23:59 vs 00:01 IST moves "today"
  assert.equal(timelinePoints('2026-11-22', new Date('2026-10-22T18:29:00Z')), 15);
  assert.equal(timelinePoints('2026-11-22', new Date('2026-10-22T18:31:00Z')), 25);
});

test('authority and need are unchanged; total adds up', () => {
  const { score, breakdown } = scoreLead(
    { proposal: { amount: 300000, currency: 'INR' }, expectedCloseDate: addDays(todayKey(), 10), jobTitle: 'Head of Ops', servicesCount: 2 }
  );
  assert.deepEqual(breakdown, { budget: 25, authority: 25, need: 16, timeline: 25 });
  assert.equal(score, 91);
});

test('exchange rate: reads the setting, unwraps legacy shapes, falls back to 89.62', async () => {
  assert.equal(unwrap({ value: '91.5' }), 91.5);
  assert.equal(unwrap('abc'), null);
  assert.equal(unwrap(0), null);
  assert.equal(await getUsdToInr(), 89.62);
  await Settings.create({ key: 'exchange_rate', value: { value: 90 }, category: 'general' });
  assert.equal(await getUsdToInr(), 90);
});

test('a lead saved through the API gets the new score using the live rate', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  await Settings.create({ key: 'exchange_rate', value: 100, category: 'general' });
  const lead = await mkLead({ assignedTo: owner._id, expectedCloseDate: addDays(todayKey(), 400) });
  const res = await api('PUT', `/leads/${lead._id}`, owner, { proposal: { amount: 1000, currency: 'USD', date: todayKey() } });
  assert.equal(res.status, 200);
  const saved = await Lead.findById(lead._id);
  assert.equal(saved.scoreBreakdown.budget, 15); // $1,000 at 100 = Rs 1,00,000
  assert.equal(saved.scoreBreakdown.timeline, 5);
});

test('proposal edits: validation, merge, and a system activity for every change', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const put = (proposal) => api('PUT', `/leads/${lead._id}`, owner, { proposal });
  const descriptions = async () => (await Lead.findById(lead._id)).activities.filter((a) => a.type === 'proposal').map((a) => a.description);

  assert.equal((await put({ amount: 80000 })).status, 400); // a first proposal needs an amount and a date
  assert.equal((await put({ amount: 0, date: todayKey() })).status, 400);
  assert.equal((await put({ amount: 80000, currency: 'EUR', date: todayKey() })).status, 400);
  assert.equal((await put({ amount: 80000, date: addDays(todayKey(), 1) })).status, 400); // future

  assert.equal((await put({ amount: 80000, date: todayKey() })).status, 200);
  assert.equal((await Lead.findById(lead._id)).proposal.currency, 'INR');
  assert.equal((await put({ amount: 95000 })).status, 200); // other fields keep their value
  assert.equal((await put({ currency: 'USD' })).status, 200);
  const list = await descriptions();
  assert.equal(list.length, 3);
  assert.match(list[0], /^Proposal added: ₹80,000/);
  assert.match(list[1], /changed from ₹80,000 to ₹95,000/);
  assert.match(list[2], /changed from ₹95,000 to \$95,000/);

  // sending the same values again is not a change
  assert.equal((await put({ amount: 95000, currency: 'USD' })).status, 200);
  assert.equal((await descriptions()).length, 3);
});

test('moving to Proposal Sent with a proposal writes the activity; moving back keeps the values', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const sent = await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'proposal_sent', proposal: { amount: 120000, currency: 'INR', date: todayKey() } });
  assert.equal(sent.status, 200);
  await api('PUT', `/leads/${lead._id}/stage`, owner, { stage: 'contacted' });
  const saved = await Lead.findById(lead._id);
  assert.equal(saved.proposal.amount, 120000);
  assert.equal(saved.activities.filter((a) => a.type === 'proposal').length, 1);
  assert.equal(saved.scoreBreakdown.budget, 15);
});

test('proposal PDF: upload, replace keeps exactly one, old bytes are flagged not deleted', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const first = await uploadProposal(lead._id, owner, { name: 'One.pdf' });
  assert.equal(first.status, 201);
  const second = await uploadProposal(lead._id, owner, { buffer: pdf('v2'), name: 'Two.pdf' });
  assert.equal(second.status, 201);

  const saved = await Lead.findById(lead._id);
  const proposals = saved.documentation.filter((d) => d.isProposal);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].file.filename, 'Two.pdf');
  assert.equal(saved.documentation.length, 1);
  assert.equal(saved.activities.filter((a) => a.type === 'proposal').length, 2);

  const oldRow = await StoredFile.findOne({ key: first.body.data[0].file.key });
  assert.ok(oldRow.deletedAt); // flagged for the 30-day recovery window
  assert.equal((await StoredFile.findOne({ key: proposals[0].file.key })).deletedAt, null);

  // it downloads through the normal documentation route
  const dl = await fetch(`${base}/leads/${lead._id}/documentation/${proposals[0]._id}/file`, { headers: { authorization: `Bearer ${token(owner)}` } });
  assert.equal(dl.status, 200);
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), pdf('v2'));
});

test('proposal PDF: only PDFs, 1 MB cap, owner only', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const other = await mkUser('x@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  assert.equal((await uploadProposal(lead._id, owner, { buffer: Buffer.from('not a pdf'), name: 'a.pdf' })).status, 400);
  assert.equal((await uploadProposal(lead._id, owner, { name: 'a.txt', type: 'text/plain' })).status, 400);
  assert.equal((await uploadProposal(lead._id, other)).status, 403);
  const big = Buffer.concat([pdf(), Buffer.alloc(1024 * 1024 + 10, 'a')]);
  assert.equal((await uploadProposal(lead._id, owner, { buffer: big })).status, 413);
  assert.equal((await Lead.findById(lead._id)).documentation.length, 0);
});

test('the purge job never removes a proposal file that a lead still references', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const up = await uploadProposal(lead._id, owner);
  const key = up.body.data[0].file.key;
  await StoredFile.updateOne({ key }, { $set: { deletedAt: new Date(Date.now() - 40 * 86400000) } });
  const result = await purgeDeletedFiles();
  assert.deepEqual(result, { purged: 0, restored: 1 });
  const row = await StoredFile.findOne({ key });
  assert.ok(row);
  assert.equal(row.deletedAt, null);
});

test('converting to a client carries the proposal file', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const lead = await mkLead({ company: 'Carry Co', email: 'c@carry.in', assignedTo: boss._id });
  await uploadProposal(lead._id, boss);
  const won = await api('PUT', `/leads/${lead._id}/stage`, boss, { stage: 'won' });
  assert.equal(won.status, 200);
  const client = await Client.findOne({ companyName: 'Carry Co' });
  assert.equal(client.documentation.length, 1);
  assert.equal(client.documentation[0].file.filename, 'Offer.pdf');
  assert.equal((await StoredFile.findOne()).deletedAt, null);
});

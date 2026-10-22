// Data quality: duplicate keys and matching, flags and counts, list filters, and the import endpoint.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll, models } = fx;
const Lead = require('../models/Lead');
const { emailTemplates } = require('../utils/emailService');
const { phoneKey, linkedinKey } = require('../utils/leadKeys');
const { findDuplicatesOf, duplicateLeadIds } = require('../services/leadDuplicates');
const { todayKey, addDays } = require('../utils/istDate');

let mongod;
let srv;
let base;
const sent = [];
const realTemplates = { ...emailTemplates };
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
  for (const name of ['leadAssigned', 'leadsImported']) {
    emailTemplates[name] = async (...args) => { sent.push({ name, args }); return { success: true }; };
  }
});
after(async () => {
  Object.assign(emailTemplates, realTemplates);
  srv.close();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => { await clearAll(); sent.length = 0; });

const api = async (method, url, user, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
};
const settle = () => new Promise((r) => setTimeout(r, 30));
const PERMS = ['leads.view', 'leads.create', 'leads.edit', 'leads.delete', 'clients.create'];
const tomorrow = () => addDays(todayKey(), 1);
const newLead = (over = {}) => ({
  firstName: 'Ann', lastName: 'Lee', email: 'ann@acme.in', company: 'Acme', category: 'cosmo',
  phone: '+91 98765 43210', source: 'referral', servicesInterested: [String(new mongoose.Types.ObjectId())],
  expectedCloseDate: addDays(todayKey(), 30), nextFollowUpDate: tomorrow(), ...over
});

test('phone keys: formats collapse to the same digits; short or empty values give none', () => {
  for (const p of ['+91 98765 43210', '098765 43210', '98765-43210', '(+91) 98765 43210', '9876543210']) assert.equal(phoneKey(p), '9876543210', p);
  assert.equal(phoneKey('022-1234-5678'), '02212345678'.slice(1)); // 11 digits with a leading 0
  assert.equal(phoneKey('12345'), undefined);
  assert.equal(phoneKey(''), undefined);
  assert.equal(phoneKey(undefined), undefined);
});

test('LinkedIn keys: scheme, www, country subdomain, case, slash, query and hash are ignored', () => {
  const key = 'linkedin.com/in/ann-lee';
  for (const u of ['https://www.linkedin.com/in/Ann-Lee/', 'linkedin.com/in/ann-lee', 'http://in.linkedin.com/in/ann-lee?trk=x#top', 'https://uk.linkedin.com/in/ANN-LEE']) {
    assert.equal(linkedinKey(u), key, u);
  }
  assert.equal(linkedinKey('https://example.com/in/ann-lee'), undefined);
  assert.equal(linkedinKey('https://linkedin.com/'), undefined);
  assert.equal(linkedinKey(''), undefined);
});

test('keys are stored on every save, including edits through the API', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id, phone: '+91 98765 43210', linkedinUrl: 'https://www.linkedin.com/in/ann/' });
  assert.deepEqual([lead.phoneKey, lead.linkedinKey], ['9876543210', 'linkedin.com/in/ann']);
  await api('PUT', `/leads/${lead._id}`, owner, { phone: '+91 91111 22222' });
  assert.equal((await Lead.findById(lead._id)).phoneKey, '9111122222');
});

test('duplicates match on email, phone or LinkedIn; company alone and placeholder emails never do', async () => {
  const a = await mkLead({ email: 'a@acme.in', phone: '+91 98765 43210', linkedinUrl: 'linkedin.com/in/a', company: 'Same Co' });
  const byEmail = await mkLead({ email: 'a@acme.in', company: 'Other' });
  const byPhone = await mkLead({ email: 'p@x.in', phone: '098765 43210', company: 'Other' });
  const byLinkedin = await mkLead({ email: 'l@x.in', linkedinUrl: 'https://in.linkedin.com/in/A/', company: 'Other' });
  await mkLead({ email: 'c@x.in', company: 'Same Co' }); // company alone
  await mkLead({ email: 'n@example.com', company: 'P1' });
  await mkLead({ email: 'n@example.com', company: 'P2' }); // identical placeholders
  const gone = await mkLead({ email: 'a@acme.in', isActive: false });

  const found = await findDuplicatesOf(a);
  assert.deepEqual(found.map((d) => [String(d.id), d.matching]).sort(), [
    [String(byEmail._id), 'email'], [String(byPhone._id), 'phone'], [String(byLinkedin._id), 'linkedin']
  ].sort());
  assert.ok(!found.some((d) => String(d.id) === String(gone._id)));
  const ids = await duplicateLeadIds();
  assert.equal(ids.size, 4); // a + three matches; neither company-only nor placeholder pairs
});

test('creating a lead returns possibleDuplicates but is never blocked', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  await mkLead({ firstName: 'Old', lastName: 'Ann', email: 'ann@acme.in' });
  const res = await api('POST', '/leads', owner, newLead({ assignedTo: String(owner._id) }));
  assert.equal(res.status, 201);
  assert.equal(res.body.possibleDuplicates.length, 1);
  assert.equal(res.body.possibleDuplicates[0].matching, 'email');
  assert.equal(res.body.possibleDuplicates[0].name, 'Old Ann');
  const clean = await api('POST', '/leads', owner, newLead({ assignedTo: String(owner._id), email: 'zed@zed.in', phone: '+91 90000 00001' }));
  assert.deepEqual(clean.body.possibleDuplicates, []);
});

test('the lead detail response lists its possible duplicates', async () => {
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const a = await mkLead({ email: 'same@x.in', firstName: 'Ann', lastName: 'A' });
  const b = await mkLead({ email: 'same@x.in', firstName: 'Bob', lastName: 'B' });
  const res = await api('GET', `/leads/${a._id}`, viewer);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.possibleDuplicates.map((d) => [String(d.id), d.matching]), [[String(b._id), 'email']]);
});

test('dismissal is recorded, symmetric, and owner-only', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const other = await mkUser('x@x.com', { permissions: PERMS });
  const a = await mkLead({ assignedTo: owner._id, email: 'dup@x.in' });
  const b = await mkLead({ email: 'dup@x.in' });
  assert.equal((await duplicateLeadIds()).size, 2);

  assert.equal((await api('POST', `/leads/${a._id}/duplicates/dismiss`, other, { otherLeadId: String(b._id) })).status, 403);
  assert.equal((await api('POST', `/leads/${a._id}/duplicates/dismiss`, owner, { otherLeadId: 'nope' })).status, 400);
  assert.equal((await api('POST', `/leads/${a._id}/duplicates/dismiss`, owner, { otherLeadId: String(new mongoose.Types.ObjectId()) })).status, 404);
  assert.equal((await api('POST', `/leads/${a._id}/duplicates/dismiss`, owner, { otherLeadId: String(b._id) })).status, 200);

  assert.equal((await duplicateLeadIds()).size, 0); // neither side shows it any more
  assert.deepEqual(await findDuplicatesOf(await Lead.findById(b._id)), []);
  const entry = (await Lead.findById(a._id)).activities.find((x) => x.type === 'duplicate_dismissed');
  assert.ok(entry);
  assert.equal(String(entry.user), String(owner._id));
  // dismissing twice adds nothing
  await api('POST', `/leads/${a._id}/duplicates/dismiss`, owner, { otherLeadId: String(b._id) });
  assert.equal((await Lead.findById(a._id)).activities.filter((x) => x.type === 'duplicate_dismissed').length, 1);
  // a different lead sharing the email is still flagged
  await mkLead({ email: 'dup@x.in' });
  assert.equal((await duplicateLeadIds()).size, 3);
});

test('flags: list filter, flag counts, and flags that clear themselves', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const full = await mkLead({ assignedTo: owner._id, nextFollowUpDate: tomorrow() });
  const noOwner = await mkLead({ email: 'no@x.in' });
  const noCat = await mkLead({ assignedTo: owner._id, nextFollowUpDate: tomorrow(), category: undefined });
  const placeholder = await mkLead({ assignedTo: owner._id, nextFollowUpDate: tomorrow(), email: 'noemail@acme.in' });
  const noDate = await mkLead({ assignedTo: owner._id, email: 'nd@x.in' });
  await mkLead({ stage: 'won', email: 'won@x.in' }); // closed leads are outside the open view
  void full;

  const counts = (await api('GET', '/leads/flag-counts', viewer)).body.data;
  assert.deepEqual(counts, { needs_owner: 1, needs_category: 1, needs_real_email: 1, needs_follow_up_date: 2, possible_duplicate: 0 });
  const wonCounts = (await api('GET', '/leads/flag-counts?view=won', viewer)).body.data;
  assert.equal(wonCounts.needs_owner, 1);
  assert.equal(wonCounts.needs_follow_up_date, 0); // won leads need no follow-up

  const emails = async (q) => (await api('GET', `/leads?${q}`, viewer)).body.data.map((l) => l.email).sort();
  assert.deepEqual(await emails('flag=needs_owner'), ['no@x.in']);
  assert.deepEqual(await emails('flag=needs_category'), [noCat.email]);
  assert.deepEqual(await emails('flag=needs_real_email'), ['noemail@acme.in']);
  assert.deepEqual(await emails('flag=needs_follow_up_date'), ['nd@x.in', 'no@x.in'].sort());
  // flags combine with the search without clobbering it
  assert.deepEqual(await emails('flag=needs_follow_up_date&search=nd@x.in'), ['nd@x.in']);

  // fixing the data clears the flag
  await api('PUT', `/leads/${noDate._id}/follow-up`, owner, { nextFollowUpDate: tomorrow() });
  assert.equal((await api('GET', '/leads/flag-counts', viewer)).body.data.needs_follow_up_date, 1);
  void noOwner; void placeholder;
  assert.equal((await api('GET', '/leads/flag-counts', await mkUser('n@x.com', { permissions: [] }))).status, 403);
});

test('list: follow-up filters, unassigned, and soonest-first sort with undated leads last', async () => {
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const owner = await mkUser('o@x.com');
  const today = todayKey();
  await mkLead({ email: 'late@x.in', assignedTo: owner._id, nextFollowUpDate: addDays(today, -3) });
  await mkLead({ email: 'today@x.in', assignedTo: owner._id, nextFollowUpDate: today });
  await mkLead({ email: 'soon@x.in', assignedTo: owner._id, nextFollowUpDate: addDays(today, 3) });
  await mkLead({ email: 'far@x.in', assignedTo: owner._id, nextFollowUpDate: addDays(today, 30) });
  await mkLead({ email: 'none@x.in' });
  await mkLead({ email: 'doneish@x.in', stage: 'lost', nextFollowUpDate: addDays(today, -9) });

  const emails = async (q) => (await api('GET', `/leads?${q}`, viewer)).body.data.map((l) => l.email);
  assert.deepEqual(await emails('followUp=overdue'), ['late@x.in']);
  assert.deepEqual(await emails('followUp=due_today'), ['today@x.in']);
  assert.deepEqual((await emails('followUp=this_week')).sort(), ['soon@x.in', 'today@x.in']);
  assert.deepEqual(await emails('followUp=missing'), ['none@x.in']);
  assert.deepEqual(await emails('assignedTo=unassigned'), ['none@x.in']);
  assert.deepEqual(await emails('sort=followUp'), ['late@x.in', 'today@x.in', 'soon@x.in', 'far@x.in', 'none@x.in']);
  // paging across the dated / undated boundary
  assert.deepEqual(await emails('sort=followUp&limit=2&page=2'), ['soon@x.in', 'far@x.in']);
  assert.deepEqual(await emails('sort=followUp&limit=2&page=3'), ['none@x.in']);
});

const importBody = (rows, defaults = {}) => ({
  defaults: {
    category: 'general_marketing', source: 'cold_email', servicesInterested: [String(new mongoose.Types.ObjectId())],
    expectedCloseDate: addDays(todayKey(), 30), nextFollowUpDate: tomorrow(), ...defaults
  },
  rows
});

test('import: valid rows are created with defaults, bad rows are rejected with reasons, nothing fake is generated', async () => {
  const boss = await mkUser('boss@x.com', { permissions: PERMS });
  const owner = await mkUser('owner@x.com');
  const rows = [
    { firstName: 'Ann', lastName: 'One', company: 'A Co', email: 'ann@a.in', phone: '+91 98765 43210' },
    { firstName: 'Bob', lastName: 'Two', company: 'B Co', email: 'not-an-email', phone: '+91 98765 43211' },
    { firstName: 'Cy', lastName: 'Three', company: 'C Co', email: 'cy@c.agency' }, // no phone or LinkedIn
    { firstName: 'Di', lastName: 'Four', company: 'D Co', email: 'di@d.in', linkedinUrl: 'linkedin.com/in/di', source: 'referral', category: 'cosmo' },
    { company: 'No Name', email: '' }
  ];
  const res = await api('POST', '/leads/import', boss, importBody(rows, { assignedTo: String(owner._id) }));
  assert.equal(res.status, 200);
  const { results, summary } = res.body.data;
  assert.deepEqual(summary, { total: 5, created: 2, rejected: 3, withDuplicates: 0 });
  assert.deepEqual(results.map((r) => [r.row, r.status]), [[1, 'created'], [2, 'rejected'], [3, 'rejected'], [4, 'created'], [5, 'rejected']]);
  assert.match(results[1].errors.map((e) => e.message).join(' '), /email/i);
  assert.match(results[2].errors.map((e) => e.message).join(' '), /phone number or a LinkedIn/i);

  assert.equal(await Lead.countDocuments(), 2);
  const di = await Lead.findOne({ email: 'di@d.in' });
  assert.deepEqual([di.stage, di.source, di.category, String(di.assignedTo)], ['new', 'referral', 'cosmo', String(owner._id)]);
  const ann = await Lead.findOne({ email: 'ann@a.in' });
  assert.deepEqual([ann.source, ann.category], ['cold_email', 'general_marketing']);
  assert.equal(await Lead.countDocuments({ email: /placeholder|example/ }), 0);
});

test('import: duplicates are imported and reported; a duplicate inside the file is noticed', async () => {
  const boss = await mkUser('boss@x.com', { permissions: PERMS });
  await mkLead({ email: 'exists@x.in' });
  const rows = [
    { firstName: 'E', lastName: 'One', company: 'E', email: 'exists@x.in', phone: '+91 90000 00001' },
    { firstName: 'F', lastName: 'Two', company: 'F', email: 'f@f.in', phone: '+91 90000 00002' },
    { firstName: 'F', lastName: 'Again', company: 'F2', email: 'f2@f.in', phone: '090000 00002' }
  ];
  const res = await api('POST', '/leads/import', boss, importBody(rows, { assignedTo: String(boss._id) }));
  assert.equal(res.body.data.summary.created, 3);
  assert.equal(res.body.data.summary.withDuplicates, 2);
  assert.equal(res.body.data.results[0].status, 'duplicate_warning');
  assert.equal(res.body.data.results[2].possibleDuplicates[0].matching, 'phone');
});

test('import: rules for owner, dates, size and permission', async () => {
  const boss = await mkUser('boss@x.com', { permissions: PERMS });
  const svc = await mkUser('svc@x.com', { isServiceAccount: true });
  const noCreate = await mkUser('nc@x.com', { permissions: ['leads.view'] });
  const row = { firstName: 'G', lastName: 'G', company: 'G', email: 'g@g.in', phone: '+91 90000 00003' };

  assert.equal((await api('POST', '/leads/import', noCreate, importBody([row], { assignedTo: String(boss._id) }))).status, 403);
  assert.equal((await api('POST', '/leads/import', boss, importBody([], { assignedTo: String(boss._id) }))).status, 400);
  assert.equal((await api('POST', '/leads/import', boss, importBody(Array(201).fill(row), { assignedTo: String(boss._id) }))).status, 400);

  const noOwner = await api('POST', '/leads/import', boss, importBody([row]));
  assert.equal(noOwner.body.data.summary.rejected, 1);
  const badOwner = await api('POST', '/leads/import', boss, importBody([row], { assignedTo: String(svc._id) }));
  assert.equal(badOwner.body.data.summary.rejected, 1);
  const pastDate = await api('POST', '/leads/import', boss, importBody([row], { assignedTo: String(boss._id), nextFollowUpDate: addDays(todayKey(), -1) }));
  assert.equal(pastDate.body.data.summary.rejected, 1);
  assert.match(pastDate.body.data.results[0].errors[0].message, /past/i);
  assert.equal(await Lead.countDocuments(), 0);
  assert.ok(await models.AuditLog.findOne({ entity: 'lead', action: 'import' }));
});

test('import: one summary email per owner, none per lead, none for your own leads', async () => {
  const boss = await mkUser('boss@x.com', { permissions: PERMS });
  const owner = await mkUser('owner@x.com');
  const other = await mkUser('other@x.com');
  const mk = (n, extra = {}) => ({ firstName: `F${n}`, lastName: `L${n}`, company: `Co${n}`, email: `r${n}@x.in`, phone: `+91 9000000${String(n).padStart(3, '0')}`, ...extra });
  const rows = [mk(1), mk(2), mk(3, { assignedTo: String(other._id) }), mk(4, { assignedTo: String(boss._id) })];
  const res = await api('POST', '/leads/import', boss, importBody(rows, { assignedTo: String(owner._id) }));
  assert.equal(res.body.data.summary.created, 4);
  await settle();
  assert.equal(sent.filter((s) => s.name === 'leadAssigned').length, 0);
  const summaries = sent.filter((s) => s.name === 'leadsImported').map((s) => [s.args[0].email, s.args[1]]).sort();
  assert.deepEqual(summaries, [['other@x.com', 1], ['owner@x.com', 2]]);
});

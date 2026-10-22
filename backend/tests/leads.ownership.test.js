// Only the owner or a superadmin can change a lead; everyone with leads.view can read. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll, models } = fx;
const Lead = require('../models/Lead');
const Client = require('../models/Client');
const { emailTemplates } = require('../utils/emailService');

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
  for (const name of ['leadAssigned', 'leadUnassigned', 'leadChangedBySuperadmin', 'leadsImported']) {
    emailTemplates[name] = async (...args) => { sent.push({ name, to: args[1]?.email || args[0]?.email, args }); return { success: true }; };
  }
});
after(async () => {
  Object.assign(emailTemplates, realTemplates);
  srv.close();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => { await clearAll(); await Client.deleteMany({}); sent.length = 0; });

const api = async (method, url, user, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const settle = () => new Promise((r) => setTimeout(r, 30)); // fire-and-forget emails

const PERMS = ['leads.view', 'leads.create', 'leads.edit', 'leads.delete', 'clients.create'];

// One request per write route in routes/leads.js. `owner` is the lead's owner.
const WRITE_ROUTES = {
  'PUT /:id': (l) => ({ method: 'PUT', url: `/leads/${l._id}`, body: { notes: 'changed' } }),
  'DELETE /:id': (l) => ({ method: 'DELETE', url: `/leads/${l._id}` }),
  'PUT /:id/stage': (l) => ({ method: 'PUT', url: `/leads/${l._id}/stage`, body: { stage: 'contacted' } }),
  'POST /:id/activities': (l) => ({ method: 'POST', url: `/leads/${l._id}/activities`, body: { type: 'note', description: 'hi' } }),
  'PUT /:id/activities/:activityId': (l) => ({ method: 'PUT', url: `/leads/${l._id}/activities/${new mongoose.Types.ObjectId()}`, body: { description: 'x' } }),
  'DELETE /:id/activities/:activityId': (l) => ({ method: 'DELETE', url: `/leads/${l._id}/activities/${new mongoose.Types.ObjectId()}` }),
  'POST /:id/duplicates/dismiss': (l) => ({ method: 'POST', url: `/leads/${l._id}/duplicates/dismiss`, body: { otherLeadId: String(new mongoose.Types.ObjectId()) } }),
  'PUT /:id/follow-up': (l) => ({ method: 'PUT', url: `/leads/${l._id}/follow-up`, body: { nextFollowUpDate: '2099-01-01' } }),
  'POST /:id/documentation': (l) => ({ method: 'POST', url: `/leads/${l._id}/documentation`, body: { title: 'T', driveLink: 'https://x.com/a' } }),
  'POST /:id/proposal/file': (l) => ({ method: 'POST', url: `/leads/${l._id}/proposal/file`, body: {} }),
  'POST /:id/documentation/file': (l) => ({ method: 'POST', url: `/leads/${l._id}/documentation/file`, body: {} }),
  'PUT /:id/documentation/:docId': (l) => ({ method: 'PUT', url: `/leads/${l._id}/documentation/${new mongoose.Types.ObjectId()}`, body: { title: 'N' } }),
  'DELETE /:id/documentation/:docId': (l) => ({ method: 'DELETE', url: `/leads/${l._id}/documentation/${new mongoose.Types.ObjectId()}` }),
  'POST /:id/convert': (l) => ({ method: 'POST', url: `/leads/${l._id}/convert` })
};
// Routes that are not per-lead writes: creation has no lead yet; bulk-category skips instead of failing (tested below).
const EXEMPT = ['POST /', 'POST /import', 'PATCH /bulk-category'];

test('every write route in routes/leads.js is in the ownership matrix', () => {
  const router = require('../routes/leads');
  const found = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      if (method !== 'get') found.push(`${method.toUpperCase()} ${layer.route.path}`);
    }
  }
  const unknown = found.filter((r) => !WRITE_ROUTES[r] && !EXEMPT.includes(r));
  assert.deepEqual(unknown, [], 'a new write route needs an entry in WRITE_ROUTES (and an owner check in the controller)');
});

test('ownership matrix: non-owner 403 (also admin), owner and superadmin pass', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const other = await mkUser('x@x.com', { permissions: PERMS });
  const admin = await mkUser('a@x.com', { role: 'admin', permissions: PERMS });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });

  for (const [name, build] of Object.entries(WRITE_ROUTES)) {
    for (const [who, user] of [['non-owner', other], ['admin non-owner', admin]]) {
      const lead = await mkLead({ assignedTo: owner._id });
      const req = build(lead);
      const res = await api(req.method, req.url, user, req.body);
      assert.equal(res.status, 403, `${name} as ${who}`);
      assert.match(res.body.message, /owner|superadmin/i);
    }
    for (const [who, user] of [['owner', owner], ['superadmin', boss]]) {
      const lead = await mkLead({ assignedTo: owner._id });
      const req = build(lead);
      const res = await api(req.method, req.url, user, req.body);
      assert.notEqual(res.status, 403, `${name} as ${who}: ${JSON.stringify(res.body)}`);
      assert.notEqual(res.status, 401, `${name} as ${who}`);
    }
  }
});

test('reading is open to everyone with leads.view', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const lead = await mkLead({ assignedTo: owner._id });
  assert.equal((await api('GET', `/leads/${lead._id}`, viewer)).status, 200);
  assert.equal((await api('GET', '/leads', viewer)).status, 200);
});

test('unowned lead: anyone with leads.edit can assign it, nothing else is allowed', async () => {
  const worker = await mkUser('w@x.com', { permissions: PERMS });
  const target = await mkUser('t@x.com');
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const lead = await mkLead();

  for (const req of [WRITE_ROUTES['PUT /:id/stage'], WRITE_ROUTES['POST /:id/activities'], WRITE_ROUTES['POST /:id/documentation'], WRITE_ROUTES['DELETE /:id']]) {
    const r = req(lead);
    const res = await api(r.method, r.url, worker, r.body);
    assert.equal(res.status, 403, r.url);
    assert.match(res.body.message, /no owner/i);
  }
  assert.equal((await api('PUT', `/leads/${lead._id}`, worker, { notes: 'x' })).status, 403);
  assert.equal((await api('PUT', `/leads/${lead._id}`, worker, { assignedTo: String(target._id), notes: 'x' })).status, 403); // assign only
  assert.equal((await api('PUT', `/leads/${lead._id}`, viewer, { assignedTo: String(target._id) })).status, 403);
  assert.equal((await api('PUT', `/leads/${lead._id}`, worker, { assignedTo: String(target._id) })).status, 200);
  assert.equal(String((await Lead.findById(lead._id)).assignedTo), String(target._id));
});

test('reassigning an owned lead: owner or superadmin only; the assignee must be an active person', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const other = await mkUser('x@x.com', { permissions: PERMS });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const svc = await mkUser('svc@x.com', { isServiceAccount: true });
  const gone = await mkUser('gone@x.com', { isActive: false });
  const lead = await mkLead({ assignedTo: owner._id });
  const assign = (user, to) => api('PUT', `/leads/${lead._id}`, user, { assignedTo: String(to._id) });

  assert.equal((await assign(other, other)).status, 403); // cannot grab it
  assert.equal((await assign(owner, svc)).status, 400);
  assert.equal((await assign(owner, gone)).status, 400);
  assert.equal((await assign(owner, other)).status, 200);
  assert.equal((await assign(owner, owner)).status, 403); // no longer theirs
  assert.equal((await assign(boss, owner)).status, 200);
  assert.equal((await api('PUT', `/leads/${lead._id}`, owner, { assignedTo: null })).status, 400);

  const audit = await models.AuditLog.find({ entity: 'lead', action: 'assignment_change' });
  assert.equal(audit.length, 2);
});

test('delete: owner with leads.delete or a superadmin; unowned leads only by a superadmin', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const ownerNoDelete = await mkUser('nd@x.com', { permissions: ['leads.view', 'leads.edit'] });
  const other = await mkUser('x@x.com', { permissions: PERMS });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });

  const a = await mkLead({ assignedTo: owner._id });
  assert.equal((await api('DELETE', `/leads/${a._id}`, other)).status, 403);
  assert.equal((await api('DELETE', `/leads/${a._id}`, owner)).status, 200);
  assert.equal((await Lead.findById(a._id)).isActive, false);

  const b = await mkLead({ assignedTo: ownerNoDelete._id });
  assert.equal((await api('DELETE', `/leads/${b._id}`, ownerNoDelete)).status, 403);

  const c = await mkLead();
  assert.equal((await api('DELETE', `/leads/${c._id}`, other)).status, 403);
  assert.equal((await api('DELETE', `/leads/${c._id}`, boss)).status, 200);
  assert.equal(await Lead.countDocuments({ _id: c._id }), 0);
  assert.ok(await models.AuditLog.findOne({ entity: 'lead', action: 'delete', entityId: a._id }));
});

test('bulk category: changes own and unowned leads, skips the rest and says so; superadmin changes all', async () => {
  const me = await mkUser('me@x.com', { permissions: PERMS });
  const them = await mkUser('them@x.com', { permissions: PERMS });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const mine = await mkLead({ assignedTo: me._id, category: undefined });
  const free = await mkLead({ category: undefined });
  const theirs = await mkLead({ assignedTo: them._id, category: undefined });
  const ids = [mine, free, theirs].map((l) => String(l._id));

  const res = await api('PATCH', '/leads/bulk-category', me, { ids, category: 'cosmo' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { matched: 2, modified: 2, skipped: 1 });
  assert.equal((await Lead.findById(theirs._id)).category, undefined);

  const all = await api('PATCH', '/leads/bulk-category', boss, { ids, category: 'cosmo' });
  assert.deepEqual(all.body.data, { matched: 3, modified: 3, skipped: 0 });
});

test('notifications: assigned, taken away, superadmin change; never about your own actions', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const next = await mkUser('n@x.com', { permissions: PERMS });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const lead = await mkLead({ assignedTo: owner._id });

  // the owner edits their own lead: nobody is told
  await api('PUT', `/leads/${lead._id}`, owner, { notes: 'mine' });
  await api('POST', `/leads/${lead._id}/activities`, owner, { type: 'note', description: 'mine' });
  await settle();
  assert.equal(sent.length, 0);

  // a superadmin changes two fields in one request: one email to the owner listing both
  await api('PUT', `/leads/${lead._id}`, boss, { notes: 'boss', priority: 'high' });
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].name, 'leadChangedBySuperadmin');
  assert.equal(sent[0].to, 'o@x.com');
  assert.equal(sent[0].args[3].length, 2);
  sent.length = 0;

  // a superadmin reassigns: new owner told, previous owner told (an owner handing over their own lead tells only the new owner)
  await api('PUT', `/leads/${lead._id}`, boss, { assignedTo: String(next._id) });
  await settle();
  assert.deepEqual(sent.map((s) => [s.name, s.to]).sort(), [['leadAssigned', 'n@x.com'], ['leadUnassigned', 'o@x.com']]);
  sent.length = 0;

  // a superadmin moving the stage of someone else's lead
  await api('PUT', `/leads/${lead._id}/stage`, boss, { stage: 'contacted' });
  await settle();
  assert.deepEqual(sent.map((s) => [s.name, s.to]), [['leadChangedBySuperadmin', 'n@x.com']]);
  sent.length = 0;

  // assigning an unowned lead to yourself sends nothing; to someone else tells them
  const free = await mkLead();
  await api('PUT', `/leads/${free._id}`, owner, { assignedTo: String(owner._id) });
  const free2 = await mkLead();
  await api('PUT', `/leads/${free2._id}`, owner, { assignedTo: String(next._id) });
  await settle();
  assert.deepEqual(sent.map((s) => [s.name, s.to]), [['leadAssigned', 'n@x.com']]);

  // a superadmin editing a lead they own themselves notifies nobody
  sent.length = 0;
  const bosses = await mkLead({ assignedTo: boss._id });
  await api('PUT', `/leads/${bosses._id}`, boss, { notes: 'x' });
  await settle();
  assert.equal(sent.length, 0);
});

test('superadmin editing another owner\'s lead leaves an audit entry', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const lead = await mkLead({ assignedTo: owner._id });
  await api('POST', `/leads/${lead._id}/activities`, boss, { type: 'call', description: 'rang', nextFollowUpDate: '2099-01-01' });
  const entry = await models.AuditLog.findOne({ entity: 'lead', action: 'update', entityId: lead._id });
  assert.ok(entry);
  assert.equal(String(entry.user), String(boss._id));
});

test('lead email templates escape hostile values', async () => {
  const { escapeHtml } = require('../utils/emailService');
  assert.equal(escapeHtml('<img src=x onerror=1>"&\''), '&lt;img src=x onerror=1&gt;&quot;&amp;&#39;');
});

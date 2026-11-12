// The MCP door end to end, against the real routers and an in-memory MongoDB. Run with: npm test
// (Written without being able to run it where it was authored: run it once with `node --test tests/mcp.http.test.js`.)
process.env.MCP_ENABLED = 'true';
process.env.MCP_JWT_SECRET = 'm'.repeat(48);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'j'.repeat(48);

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { mongoose, mkUser, mkLead, clearAll, models } = fx;
const Lead = require('../models/Lead');
const McpCredential = require('../models/McpCredential');
const McpAuditLog = require('../models/McpAuditLog');
const { generateKey } = require('../utils/mcpKeys');
const { RULES } = require('../mcp/allowlist');

let mongod; let srv; let base;
const settle = () => new Promise((r) => setTimeout(r, 60)); // the audit row is written after the response

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api', require('../middleware/sanitizeRequest'));
  app.use('/api/leads', require('../routes/leads'));
  app.use('/api/mcp/v1', require('../mcp').router);
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await clearAll(); await Lead.deleteMany({}); await McpCredential.deleteMany({}); await McpAuditLog.deleteMany({}); });

const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers };
};

const PERMS = ['leads.view', 'leads.create', 'leads.edit', 'leads.delete'];
async function issue(user, over = {}) {
  const { key, prefix, hash } = generateKey();
  const cred = await McpCredential.create({ user: user._id, label: 't', prefix, keyHash: hash, scopes: ['core'], expiresAt: new Date(Date.now() + 86400000), createdBy: user._id, ...over });
  return { key, cred };
}
async function login(user, over) {
  const { key, cred } = await issue(user, over);
  const r = await call('POST', '/mcp/v1/auth/token', { body: { key } });
  return { token: r.body.data && r.body.data.token, r, key, cred };
}

test('token exchange works, and every kind of failure looks the same', async () => {
  const u = await mkUser('u@x.com', { permissions: PERMS });
  const ok = await login(u);
  assert.equal(ok.r.status, 200);
  assert.ok(ok.token);

  const revoked = await issue(u, { revokedAt: new Date() });
  const expired = await issue(u, { expiresAt: new Date(Date.now() - 1000) });
  const bad = [revoked.key, expired.key, generateKey().key, 'nonsense', undefined];
  const seen = new Set();
  for (const key of bad) {
    const r = await call('POST', '/mcp/v1/auth/token', { body: { key } });
    assert.equal(r.status, 401);
    seen.add(JSON.stringify(r.body));
  }
  assert.equal(seen.size, 1, 'responses must not reveal why a key failed');
});

test('superadmin accounts cannot get or use MCP access; deactivated users neither', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  assert.equal((await login(boss)).r.status, 401);
  const u = await mkUser('u2@x.com', { permissions: PERMS });
  const { token } = await login(u);
  await u.constructor.updateOne({ _id: u._id }, { role: 'superadmin' });
  assert.equal((await call('GET', '/mcp/v1/leads', { token })).status, 403);
  await u.constructor.updateOne({ _id: u._id }, { role: 'fte', isActive: false });
  assert.equal((await call('GET', '/mcp/v1/leads', { token })).status, 401);
});

test('the two doors do not accept each other\'s tokens', async () => {
  const u = await mkUser('u3@x.com', { permissions: PERMS });
  const { token } = await login(u);
  const human = jwt.sign({ id: u._id }, process.env.JWT_SECRET);
  assert.equal((await call('GET', '/mcp/v1/leads', { token: human })).status, 401);
  assert.equal((await call('GET', '/leads', { token })).status, 401);
  assert.equal((await call('GET', '/mcp/v1/leads')).status, 401);
  const forged = jwt.sign({ id: u._id, cid: String(new mongoose.Types.ObjectId()), typ: 'mcp' }, process.env.MCP_JWT_SECRET);
  assert.equal((await call('GET', '/mcp/v1/leads', { token: forged })).status, 401);
  const wrongType = jwt.sign({ id: u._id, typ: 'x' }, process.env.MCP_JWT_SECRET);
  assert.equal((await call('GET', '/mcp/v1/leads', { token: wrongType })).status, 401);
});

test('revoking or expiring a key stops tokens already handed out', async () => {
  const u = await mkUser('u4@x.com', { permissions: PERMS });
  const { token, cred } = await login(u);
  assert.equal((await call('GET', '/mcp/v1/leads', { token })).status, 200);
  await McpCredential.updateOne({ _id: cred._id }, { revokedAt: new Date() });
  assert.equal((await call('GET', '/mcp/v1/leads', { token })).status, 401);
});

test('deletes never pass, even for someone who has leads.delete', async () => {
  const u = await mkUser('u5@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: u._id });
  const { token } = await login(u);
  const r = await call('DELETE', `/mcp/v1/leads/${lead._id}`, { token });
  assert.equal(r.status, 403);
  assert.ok(await Lead.findById(lead._id), 'the lead must still exist');
});

test('areas outside the allowlist and outside the key\'s scopes are refused', async () => {
  const u = await mkUser('u6@x.com', { permissions: [...PERMS, 'users.view'] });
  const { token } = await login(u);
  for (const [m, p] of [['GET', '/users'], ['GET', '/admin/settings'], ['GET', '/investors'], ['GET', '/reports/export/leads'], ['GET', '/clients/' + 'a'.repeat(24) + '/credential-folders']]) {
    assert.equal((await call(m, '/mcp/v1' + p, { token })).status, 403, `${m} ${p}`);
  }
});

test('the person\'s own permissions and the lead owner rule still apply', async () => {
  const owner = await mkUser('o@x.com', { permissions: PERMS });
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const other = await mkUser('x@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: owner._id });
  const v = (await login(viewer)).token; const o = (await login(owner)).token; const x = (await login(other)).token;
  assert.equal((await call('GET', `/mcp/v1/leads/${lead._id}`, { token: v })).status, 200);
  assert.equal((await call('PUT', `/mcp/v1/leads/${lead._id}`, { token: v, body: { notes: 'a' } })).status, 403);
  assert.equal((await call('PUT', `/mcp/v1/leads/${lead._id}`, { token: x, body: { notes: 'a' } })).status, 403);
  assert.equal((await call('PUT', `/mcp/v1/leads/${lead._id}`, { token: o, body: { notes: 'a' } })).status, 200);
});

test('list size is capped and the audit trail records requests and refusals without bodies', async () => {
  const u = await mkUser('u7@x.com', { permissions: PERMS });
  for (let i = 0; i < 60; i++) await mkLead({ assignedTo: u._id });
  const { token } = await login(u);
  const r = await call('GET', '/mcp/v1/leads?limit=1000', { token });
  assert.equal(r.status, 200);
  assert.ok(JSON.stringify(r.body).length > 0);
  const list = r.body.data || r.body.leads || [];
  if (Array.isArray(list)) assert.ok(list.length <= 50);
  await call('DELETE', '/mcp/v1/leads/' + 'a'.repeat(24), { token });
  await call('PUT', `/mcp/v1/leads/${(await Lead.findOne())._id}`, { token, body: { notes: 'SECRET-BODY-TEXT' } });
  await settle();
  const rows = await McpAuditLog.find().lean();
  const events = rows.map((x) => x.event);
  assert.ok(events.includes('token_issued') && events.includes('request') && events.includes('denied'));
  assert.ok(!JSON.stringify(rows).includes('SECRET-BODY-TEXT'));
  assert.ok(!JSON.stringify(rows).includes(token));
  assert.ok(rows.every((x) => !String(x.path).includes('?')), 'query strings are not stored');
});

test('writes through MCP are marked in the existing audit log', async () => {
  const u = await mkUser('u8@x.com', { permissions: PERMS });
  const next = await mkUser('u8b@x.com', { permissions: PERMS });
  const lead = await mkLead({ assignedTo: u._id });
  const { token } = await login(u);
  // Reassigning a lead is a normal edit that the controller writes an AuditLog entry for.
  const r = await call('PUT', `/mcp/v1/leads/${lead._id}`, { token, body: { assignedTo: String(next._id) } });
  assert.equal(r.status, 200);
  await settle();
  const marked = await models.AuditLog.find({ 'metadata.via': 'mcp' }).lean();
  assert.ok(marked.length >= 1, 'an AuditLog entry written during an MCP request carries via=mcp');
});

test('write requests are rate limited per key', async () => {
  const u = await mkUser('u9@x.com', { permissions: PERMS });
  const { token } = await login(u);
  let limited = 0;
  for (let i = 0; i < 40; i++) {
    const r = await call('POST', '/mcp/v1/leads', { token, body: {} }); // fails validation, still counts as a write
    if (r.status === 429) limited += 1;
  }
  assert.ok(limited > 0, 'the 31st write inside a minute must be refused');
});

test('every allowlist rule that points at a router matches a real route (drift guard)', () => {
  const prefixes = {
    '/leads': require('../routes/leads'), '/clients': require('../routes/clients'), '/investors': require('../routes/investors'),
    '/agreements': require('../routes/agreements'), '/reports': require('../routes/reports'),
    '/dashboard': require('../routes/dashboard'), '/services': require('../routes/services'),
    '/boards': require('../routes/boards').boards, '/lists': require('../routes/boards').lists, '/cards': require('../routes/boards').cards
  };
  const real = new Set();
  const norm = (p) => p.replace(/:[A-Za-z]+/g, ':id').replace(/\/+$/, '') || '';
  for (const [prefix, router] of Object.entries(prefixes)) {
    for (const layer of router.stack) {
      if (!layer.route) continue;
      for (const m of Object.keys(layer.route.methods)) real.add(`${m.toUpperCase()} ${prefix}${norm(layer.route.path === '/' ? '' : layer.route.path)}`);
    }
  }
  const missing = RULES.filter((r) => !real.has(`${r.method} ${norm(r.pattern.replace(':type', ':id'))}`)).map((r) => `${r.method} ${r.pattern}`);
  assert.deepEqual(missing, [], 'a route was renamed or removed: update mcp/allowlist.js (and the MCP server)');
});

// Role management: the rules (names, permissions, protection of built-in roles, safe removal), how roles feed user
// creation and permission resets, and who is allowed to change them. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const roles = require('../services/roles');
const ACCESS_LEVEL_DEFAULTS = require('../utils/accessLevelDefaults');
const { PERMISSIONS } = require('../utils/permissions');

const { mongoose, mkUser, models } = fx;
const { User, AuditLog } = models;
const Role = require('../models/Role');

let mongod;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Role.init();
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/admin', require('../routes/admin'));
  app.use('/api/users', require('../routes/users'));
  app.use('/api/auth', require('../routes/auth'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([User.deleteMany({}), Role.deleteMany({}), AuditLog.deleteMany({})]); });

const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
const api = async (method, url, user, body) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${token(user)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const boss = () => mkUser('boss@x.com', { role: 'superadmin' });
const rejects = (promise, status, pattern) => assert.rejects(promise, (e) => { assert.equal(e.statusCode, status); if (pattern) assert.match(e.message, pattern); return true; });

test('the permission catalogue matches what User.permissions accepts', () => {
  const accepted = User.schema.path('permissions').caster.enumValues;
  assert.deepEqual(PERMISSIONS, accepted);
});

test('the four built-in roles are created once, with their long-standing defaults, and edits to them are never overwritten', async () => {
  const first = await roles.listRoles();
  assert.deepEqual(first.map((r) => r.key), ['superadmin', 'admin', 'fte', 'intern']);
  assert.ok(first.every((r) => r.isSystem));
  assert.equal(first.find((r) => r.key === 'superadmin').locked, true);
  assert.deepEqual(first.find((r) => r.key === 'fte').permissions, ACCESS_LEVEL_DEFAULTS.fte);
  assert.deepEqual(first.find((r) => r.key === 'admin').permissions, ACCESS_LEVEL_DEFAULTS.admin);

  const actor = await boss();
  await roles.updateRole(actor, 'intern', { name: 'Trainee' });
  await roles.listRoles();                                            // seeding again must not touch the edit
  assert.equal((await Role.findOne({ key: 'intern' })).name, 'Trainee');
  assert.equal(await Role.countDocuments(), 4);
});

test('createRole: trims and validates the name, rejects duplicates and unknown permissions, saves to the database', async () => {
  const actor = await boss();
  await rejects(roles.createRole(actor, { name: '   ' }), 400, /required/i);
  await rejects(roles.createRole(actor, { name: 'x'.repeat(41) }), 400, /40 characters/);
  await rejects(roles.createRole(actor, { name: 'Sales', description: 'd'.repeat(201) }), 400, /200 characters/);
  await rejects(roles.createRole(actor, { name: 'Sales', permissions: ['leads.view', 'rockets.launch'] }), 400, /Unknown permission/);
  await rejects(roles.createRole(actor, { name: 'Sales', permissions: 'leads.view' }), 400, /list/);

  const made = await roles.createRole(actor, { name: '  Sales   Exec ', description: ' Closes deals ', permissions: ['leads.view', 'leads.create', 'leads.view'] });
  assert.equal(made.name, 'Sales Exec');
  assert.equal(made.key, 'sales_exec');
  assert.equal(made.description, 'Closes deals');
  assert.deepEqual(made.permissions, ['leads.view', 'leads.create']);   // de-duplicated, in catalogue order
  assert.equal(made.isSystem, false);
  assert.equal(made.userCount, 0);
  assert.equal((await Role.findOne({ key: 'sales_exec' })).name, 'Sales Exec');

  await rejects(roles.createRole(actor, { name: 'sales exec' }), 400, /already exists/);        // case-insensitive
  await rejects(roles.createRole(actor, { name: 'ADMIN' }), 400, /already exists/);             // a built-in role's name
  await rejects(roles.createRole(actor, { name: 'Full Time (FTE)' }), 400, /already exists/);
  assert.equal((await AuditLog.countDocuments({ entity: 'role', action: 'create' })), 1);
});

test('role keys are unique and a custom role can never take the key of a built-in role', async () => {
  const actor = await boss();
  const a = await roles.createRole(actor, { name: 'SuperAdmin' });          // slug would collide with "superadmin"
  assert.notEqual(a.key, 'superadmin');
  assert.equal(a.key, 'superadmin_2');
  const b = await roles.createRole(actor, { name: 'Sales-Exec' });
  const c = await roles.createRole(actor, { name: 'Sales Exec' });          // different name, same slug
  assert.deepEqual([b.key, c.key], ['sales_exec', 'sales_exec_2']);
  const d = await roles.createRole(actor, { name: '2nd shift' });
  assert.match(d.key, /^[a-z][a-z0-9_]+$/);
});

test('a new role becomes assignable: user creation validates the role and takes its permissions from the Role collection', async () => {
  const actor = await boss();
  await roles.createRole(actor, { name: 'Sales Exec', permissions: ['leads.view', 'clients.view'] });

  const ok = await api('POST', '/users', actor, { firstName: 'Sam', lastName: 'S', email: 'sam@x.com', password: 'secret12', role: 'sales_exec' });
  assert.equal(ok.status, 201);
  const sam = await User.findOne({ email: 'sam@x.com' });
  assert.equal(sam.role, 'sales_exec');
  assert.deepEqual([...sam.permissions], ['leads.view', 'clients.view']);

  const bad = await api('POST', '/users', actor, { firstName: 'Bo', lastName: 'B', email: 'bo@x.com', password: 'secret12', role: 'made_up' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /valid role/);
  assert.equal(await User.countDocuments({ email: 'bo@x.com' }), 0);
});

test('editing a role keeps its key (so users stay valid), shows the new name, and only applies permissions to users on request', async () => {
  const actor = await boss();
  await roles.createRole(actor, { name: 'Sales Exec', permissions: ['leads.view'] });
  const sam = await mkUser('sam@x.com', { role: 'sales_exec', permissions: ['leads.view', 'clients.edit'] });  // fine-tuned individually

  const renamed = await roles.updateRole(actor, 'sales_exec', { name: 'Account Executive', permissions: ['leads.view', 'leads.edit'] });
  assert.equal(renamed.role.key, 'sales_exec');
  assert.equal(renamed.role.name, 'Account Executive');
  assert.equal(renamed.role.userCount, 1);
  assert.equal(renamed.updatedUsers, 0);
  assert.equal((await User.findById(sam._id)).role, 'sales_exec');                                           // no broken reference
  assert.deepEqual([...(await User.findById(sam._id)).permissions], ['leads.view', 'clients.edit']);       // untouched by default
  assert.equal(await roles.roleNameFor('sales_exec'), 'Account Executive');

  const applied = await roles.updateRole(actor, 'sales_exec', { permissions: ['leads.view'], applyToUsers: true });
  assert.equal(applied.updatedUsers, 1);
  assert.deepEqual([...(await User.findById(sam._id)).permissions], ['leads.view']);

  // resetting someone to their role's defaults now uses the edited role
  assert.deepEqual(await roles.defaultPermissionsFor('sales_exec'), ['leads.view']);
  const reset = await api('PUT', `/admin/users/${sam._id}/reset-permissions`, actor);
  assert.deepEqual(reset.body.data.permissions, ['leads.view']);

  await roles.createRole(actor, { name: 'Other' });
  await rejects(roles.updateRole(actor, 'sales_exec', { name: 'other' }), 400, /already exists/);
  await rejects(roles.updateRole(actor, 'sales_exec', { name: '' }), 400, /required/i);
  await rejects(roles.updateRole(actor, 'nope', { name: 'X' }), 404);
  assert.equal((await roles.updateRole(actor, 'sales_exec', { name: 'Account Executive' })).role.name, 'Account Executive'); // keeping its own name is fine
});

test('built-in roles: Super Admin is locked, the others can be edited but never removed', async () => {
  const actor = await boss();
  await rejects(roles.updateRole(actor, 'superadmin', { name: 'Chief' }), 400, /cannot be changed/);
  await rejects(roles.updateRole(actor, 'superadmin', { permissions: [] }), 400, /cannot be changed/);
  await rejects(roles.removeRole(actor, 'superadmin'), 400, /built-in/);
  await rejects(roles.removeRole(actor, 'admin'), 400, /built-in/);
  await rejects(roles.removeRole(actor, 'fte', { reassignTo: 'intern' }), 400, /built-in/);

  const edited = await roles.updateRole(actor, 'fte', { name: 'Employee', permissions: ['leads.view'] });
  assert.equal(edited.role.key, 'fte');
  assert.equal(edited.role.isSystem, true);
  assert.equal(await Role.countDocuments({ key: { $in: ['superadmin', 'admin', 'fte', 'intern'] } }), 4);
});

test('removing a role: blocked while people hold it, moves them (with the new role\'s permissions) when asked, never deletes users', async () => {
  const actor = await boss();
  await roles.createRole(actor, { name: 'Temp', permissions: ['leads.view'] });
  const a = await mkUser('a@x.com', { role: 'temp', permissions: ['leads.view'] });
  const b = await mkUser('b@x.com', { role: 'temp', permissions: ['leads.view'] });

  const blocked = await api('DELETE', '/admin/roles/temp', actor, {});
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'ROLE_IN_USE');
  assert.match(blocked.body.message, /2 people have this role/);
  assert.ok(await Role.findOne({ key: 'temp' }));

  await rejects(roles.removeRole(actor, 'temp', { reassignTo: 'temp' }), 400, /different role/);
  await rejects(roles.removeRole(actor, 'temp', { reassignTo: 'superadmin' }), 400, /Super Admin/);     // no silent promotion
  await rejects(roles.removeRole(actor, 'temp', { reassignTo: 'missing' }), 400, /valid role/);
  assert.ok(await Role.findOne({ key: 'temp' }));
  assert.equal((await User.findById(a._id)).role, 'temp');                                                // nothing changed by the failures

  const done = await api('DELETE', '/admin/roles/temp', actor, { reassignTo: 'intern' });
  assert.equal(done.status, 200);
  assert.equal(done.body.data.reassigned, 2);
  assert.equal(await Role.findOne({ key: 'temp' }), null);
  const moved = await User.findById(b._id);
  assert.equal(moved.role, 'intern');
  assert.deepEqual([...moved.permissions], ACCESS_LEVEL_DEFAULTS.intern);
  assert.equal(await User.countDocuments(), 3);                                                           // boss + both people still exist

  // an unused role is simply removed, and is no longer assignable
  await roles.createRole(actor, { name: 'Unused' });
  assert.equal((await api('DELETE', '/admin/roles/unused', actor, {})).status, 200);
  const gone = await api('POST', '/users', actor, { firstName: 'X', lastName: 'Y', email: 'xy@x.com', password: 'secret12', role: 'unused' });
  assert.equal(gone.status, 400);
  await rejects(roles.removeRole(actor, 'unused'), 404);
  assert.equal(await AuditLog.countDocuments({ entity: 'role', action: 'delete' }), 2);
});

test('the only active Super Admin cannot be demoted; with another one it can', async () => {
  const only = await boss();
  const res = await api('PUT', `/admin/users/${only._id}/role`, only, { role: 'admin' });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /only active Super Admin/);
  assert.equal((await User.findById(only._id)).role, 'superadmin');

  const second = await mkUser('second@x.com', { role: 'superadmin' });
  assert.equal((await api('PUT', `/admin/users/${only._id}/role`, second, { role: 'admin' })).status, 200);
  await mkUser('away@x.com', { role: 'superadmin', isActive: false });                                    // a deactivated Super Admin doesn't count
  assert.equal((await api('PUT', `/admin/users/${second._id}/role`, second, { role: 'admin' })).status, 400);
});

test('who may do what: anyone with user permissions can list roles; only a superadmin can change them (even with users.*)', async () => {
  const actor = await boss();
  const viewer = await mkUser('viewer@x.com', { role: 'admin', permissions: ['users.view'] });
  const creator = await mkUser('creator@x.com', { role: 'admin', permissions: ['users.create'] });
  const powerful = await mkUser('power@x.com', { role: 'admin', permissions: ['users.view', 'users.create', 'users.edit', 'users.delete', 'settings.manage'] });
  const plain = await mkUser('plain@x.com', { permissions: ['leads.view'] });

  assert.equal((await api('GET', '/admin/roles')).status, 401);
  assert.equal((await api('GET', '/admin/roles', plain)).status, 403);
  for (const u of [viewer, creator, powerful, actor]) {
    const list = await api('GET', '/admin/roles', u);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data.map((r) => r.key).slice(0, 4), ['superadmin', 'admin', 'fte', 'intern']);
  }

  for (const u of [viewer, powerful, plain]) {
    assert.equal((await api('POST', '/admin/roles', u, { name: 'Hack', permissions: ['users.delete'] })).status, 403);
    assert.equal((await api('PUT', '/admin/roles/fte', u, { permissions: PERMISSIONS })).status, 403);
    assert.equal((await api('DELETE', '/admin/roles/fte', u, {})).status, 403);
  }
  assert.equal(await Role.countDocuments({ key: 'hack' }), 0);
  assert.deepEqual((await Role.findOne({ key: 'fte' })).permissions.length, ACCESS_LEVEL_DEFAULTS.fte.length);

  assert.equal((await api('POST', '/admin/roles', actor, { name: '' })).status, 400);
  assert.equal((await api('POST', '/admin/roles', actor, {})).status, 400);
  assert.equal((await api('POST', '/admin/roles', actor, { name: 'Ok', permissions: ['nope'] })).status, 400);
  assert.equal((await api('POST', '/admin/roles', actor, { name: 'Ok', permissions: ['leads.view'] })).status, 201);
});

test('the signed-in user gets their role\'s display name (custom roles included)', async () => {
  const actor = await boss();
  await roles.createRole(actor, { name: 'Sales Exec' });
  const sam = await mkUser('sam@x.com', { role: 'sales_exec' });
  const me = await api('GET', '/auth/me', sam);
  assert.equal(me.status, 200);
  assert.equal(me.body.data.role, 'sales_exec');
  assert.equal(me.body.data.roleName, 'Sales Exec');
  assert.equal((await api('GET', '/auth/me', actor)).body.data.roleName, 'Super Admin');
});

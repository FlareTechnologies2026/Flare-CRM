// Users and roles that still hold the permissions of the removed Projects feature keep working: the stale entries are
// dropped on save instead of failing validation. In-memory MongoDB. Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const roles = require('../services/roles');
const { schemas } = require('../middleware/validate');
const { RETIRED_PERMISSIONS, PERMISSIONS } = require('../utils/permissions');

const { mongoose, mkUser, models } = fx;
const { User } = models;
const Role = require('../models/Role');

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('the retired permissions are no longer grantable', () => {
  for (const p of RETIRED_PERMISSIONS) assert.ok(!PERMISSIONS.includes(p));
});

test('an old user who still holds projects.* in the database can be read and saved; the stale entries disappear', async () => {
  const u = await mkUser('old@x.com');
  await User.collection.updateOne({ _id: u._id }, { $set: { permissions: ['leads.view', 'projects.view', 'projects.edit'] } });
  const loaded = await User.findById(u._id);
  assert.deepEqual([...loaded.permissions], ['leads.view', 'projects.view', 'projects.edit']); // reading never fails
  loaded.firstName = 'Renamed';
  await loaded.save();
  assert.deepEqual([...(await User.findById(u._id)).permissions], ['leads.view']);
});

test('a role update that still carries projects.* is accepted and cleaned', async () => {
  assert.deepEqual(roles.cleanPermissions(['projects.view', 'leads.view']), ['leads.view']);
  const r = new Role({ name: 'Old', key: 'old', permissions: ['projects.delete', 'leads.view'] });
  await r.save();
  assert.deepEqual([...(await Role.findById(r._id)).permissions], ['leads.view']);
});

test('the permission Joi schema strips projects.* but still rejects unknown permissions', () => {
  const ok = schemas.updateUserPermissions.validate({ permissions: ['projects.view', 'leads.view'] });
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.value.permissions, ['leads.view']);
  assert.ok(schemas.updateUserPermissions.validate({ permissions: ['nope.view'] }).error);
});

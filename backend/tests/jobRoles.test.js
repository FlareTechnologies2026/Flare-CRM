// Job roles (what people do) are database-backed and editable, and completely separate from access-level roles.
// Covers seeding, validation, rename-by-key, safe removal (people and KPIs), and who may change them. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const jobRoles = require('../services/jobRoles');
const definitions = require('../services/kpi/definitions');
const periods = require('../services/kpi/periods');
const JobRole = require('../models/JobRole');
const Role = require('../models/Role');
const Settings = require('../models/Settings');

const { mongoose, mkUser, models } = fx;
const { User, KpiDefinition, KpiAssignment, KpiPeriodResult } = models;

let mongod;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([JobRole.init(), KpiAssignment.init(), KpiPeriodResult.init()]);
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/admin', require('../routes/admin'));
  app.use('/api/users', require('../routes/users'));
  app.use('/api/kpis', require('../routes/kpis'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), JobRole.deleteMany({}), Settings.deleteMany({}), KpiDefinition.deleteMany({}), KpiAssignment.deleteMany({}), KpiPeriodResult.deleteMany({}), Role.deleteMany({})]);
});

const NOW = new Date('2026-10-15T06:30:00Z');
const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
const api = async (method, url, user, body) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${token(user)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const boss = () => mkUser('boss@x.com', { role: 'superadmin' });
const rejects = (promise, status, pattern) => assert.rejects(promise, (e) => { assert.equal(e.statusCode, status); if (pattern) assert.match(e.message, pattern); return true; });
const kpi = (actor, over = {}) => definitions.create(actor, {
  name: 'Cards completed', description: 'Steady delivery', source: 'auto', metricKey: 'cards_completed', frequency: 'monthly', defaultTarget: 5, jobRole: 'graphic_designer', ...over
}, NOW).then((r) => r.definition);

test('the original seven job roles are seeded once with their old keys; deleting one is never undone', async () => {
  const list = await jobRoles.listJobRoles();
  assert.deepEqual(list.map((r) => r.key).sort(), ['graphic_designer', 'influencer_marketing', 'performance_marketer', 'project_manager', 'sde', 'social_media_manager', 'web_developer']);
  assert.equal(list.find((r) => r.key === 'sde').name, 'Software Development Engineer (SDE)');
  await jobRoles.listJobRoles();
  assert.equal(await JobRole.countDocuments(), 7);                             // seeding twice adds nothing

  const actor = await boss();
  await jobRoles.removeJobRole(actor, 'influencer_marketing');
  await jobRoles.listJobRoles();
  await jobRoles.ensureSeedJobRoles();
  assert.equal(await JobRole.findOne({ key: 'influencer_marketing' }), null);  // not resurrected
  assert.equal(await JobRole.countDocuments(), 6);
});

test('existing users and KPIs that reference the original keys stay valid with no data fix-up', async () => {
  const actor = await boss();
  const des = await mkUser('des@x.com', { jobRole: 'graphic_designer' });      // written before any job role document exists
  const def = await kpi(actor);                                                  // creating a KPI seeds, then validates
  assert.ok(await JobRole.findOne({ key: 'graphic_designer' }));
  assert.equal((await User.findById(des._id)).jobRole, 'graphic_designer');
  assert.equal(def.jobRole, 'graphic_designer');
  assert.equal(await KpiAssignment.countDocuments({ definition: def._id, owner: des._id }), 1);
});

test('createJobRole: trims and validates, rejects duplicates (case-insensitive), builds a unique key', async () => {
  const actor = await boss();
  await rejects(jobRoles.createJobRole(actor, { name: '   ' }), 400, /required/i);
  await rejects(jobRoles.createJobRole(actor, { name: 'x'.repeat(41) }), 400, /40 characters/);
  await rejects(jobRoles.createJobRole(actor, { name: 'graphic designer' }), 400, /already exists/);   // an existing one, other case

  const a = await jobRoles.createJobRole(actor, { name: '  HR   Executive ' });
  assert.deepEqual([a.name, a.key, a.userCount, a.kpiCount], ['HR Executive', 'hr_executive', 0, 0]);
  const b = await jobRoles.createJobRole(actor, { name: 'HR-Executive' });                              // different name, same slug
  assert.equal(b.key, 'hr_executive_2');
  const c = await jobRoles.createJobRole(actor, { name: '3D Artist' });
  assert.match(c.key, /^[a-z][a-z0-9_]+$/);
  assert.equal((await JobRole.findOne({ key: 'hr_executive' })).name, 'HR Executive');                   // persisted
});

test('a new job role is usable at once: user creation, user edit and KPI definitions accept it, unknown ones are refused', async () => {
  const actor = await boss();
  await jobRoles.createJobRole(actor, { name: 'Data Analyst' });

  const made = await api('POST', '/users', actor, { firstName: 'Dee', lastName: 'A', email: 'dee@x.com', password: 'secret12', jobRole: 'data_analyst' });
  assert.equal(made.status, 201);
  assert.equal((await User.findOne({ email: 'dee@x.com' })).jobRole, 'data_analyst');

  const bad = await api('POST', '/users', actor, { firstName: 'Bo', lastName: 'B', email: 'bo@x.com', password: 'secret12', jobRole: 'astronaut' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /valid job role/);

  const sam = await mkUser('sam@x.com');
  assert.equal((await api('PUT', `/users/${sam._id}`, actor, { jobRole: 'data_analyst' })).status, 200);
  assert.equal((await api('PUT', `/users/${sam._id}`, actor, { jobRole: 'astronaut' })).status, 400);
  assert.equal((await api('PUT', `/users/${sam._id}`, actor, { jobRole: '' })).status, 200);              // empty clears it
  assert.equal((await User.findById(sam._id)).jobRole, null);

  const def = await kpi(actor, { name: 'Reports built', jobRole: 'data_analyst' });
  assert.equal(def.jobRole, 'data_analyst');
  assert.equal(await KpiAssignment.countDocuments({ definition: def._id }), 1);                           // Dee owns it automatically
  await assert.rejects(kpi(actor, { name: 'Nope', jobRole: 'astronaut' }), (e) => e.statusCode === 400);

  const meta = await api('GET', '/kpis/meta', actor);                                                    // what the KPI dropdowns read
  assert.ok(meta.body.data.jobRoles.some((r) => r.key === 'data_analyst' && r.label === 'Data Analyst'));
});

test('renaming changes only the display name: keys, users and KPIs are untouched and still resolve', async () => {
  const actor = await boss();
  const des = await mkUser('des@x.com', { jobRole: 'graphic_designer' });
  const def = await kpi(actor);
  const before = { user: await User.findById(des._id).lean(), def: await KpiDefinition.findById(def._id).lean() };

  const renamed = await jobRoles.renameJobRole(actor, 'graphic_designer', { name: 'Creative Designer' });
  assert.deepEqual([renamed.key, renamed.name, renamed.userCount, renamed.kpiCount], ['graphic_designer', 'Creative Designer', 1, 1]);
  assert.deepEqual(await User.findById(des._id).lean(), before.user);
  assert.deepEqual(await KpiDefinition.findById(def._id).lean(), before.def);
  assert.equal((await jobRoles.listJobRoles()).find((r) => r.key === 'graphic_designer').label, 'Creative Designer');

  await rejects(jobRoles.renameJobRole(actor, 'graphic_designer', { name: 'project manager' }), 400, /already exists/);
  await rejects(jobRoles.renameJobRole(actor, 'graphic_designer', { name: '' }), 400, /required/i);
  await rejects(jobRoles.renameJobRole(actor, 'nope', { name: 'X' }), 404);
  assert.equal((await jobRoles.renameJobRole(actor, 'graphic_designer', { name: 'creative designer' })).name, 'creative designer'); // case change of its own name
});

test('removing an unused job role needs no choices; one in use asks what happens to people and KPIs, and never orphans them', async () => {
  const actor = await boss();
  const des = await mkUser('des@x.com', { jobRole: 'graphic_designer' });
  const dev = await mkUser('dev@x.com', { jobRole: 'web_developer' });
  await jobRoles.listJobRoles();

  assert.equal((await api('DELETE', '/admin/job-roles/performance_marketer', actor, {})).status, 200);     // nobody uses it

  const blocked = await api('DELETE', '/admin/job-roles/graphic_designer', actor, {});
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'JOB_ROLE_IN_USE');
  assert.match(blocked.body.message, /1 person/);
  await rejects(jobRoles.removeJobRole(actor, 'graphic_designer', { reassignTo: 'graphic_designer' }), 400, /different/);
  await rejects(jobRoles.removeJobRole(actor, 'graphic_designer', { reassignTo: 'nope' }), 400, /valid job role/);
  await rejects(jobRoles.removeJobRole(actor, 'graphic_designer', { reassignTo: 'web_developer', clear: true }), 400, /not both/);
  assert.ok(await JobRole.findOne({ key: 'graphic_designer' }));
  assert.equal((await User.findById(des._id)).jobRole, 'graphic_designer');                                  // nothing changed by the failures

  const moved = await api('DELETE', '/admin/job-roles/graphic_designer', actor, { reassignTo: 'web_developer' });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.data.users, 1);
  assert.equal(await JobRole.findOne({ key: 'graphic_designer' }), null);
  assert.equal((await User.findById(des._id)).jobRole, 'web_developer');
  assert.equal(await User.countDocuments({ jobRole: 'graphic_designer' }), 0);

  const cleared = await api('DELETE', '/admin/job-roles/web_developer', actor, { clear: true });
  assert.equal(cleared.status, 200);
  assert.equal((await User.findById(des._id)).jobRole, null);
  assert.equal((await User.findById(dev._id)).jobRole, null);
  assert.equal(await User.countDocuments(), 3);                                                              // nobody was deleted
});

test('removing a job role moves its KPIs and the people\'s KPI assignments with it; a KPI with history blocks removal until archived', async () => {
  const actor = await boss();
  const des = await mkUser('des@x.com', { jobRole: 'graphic_designer' });
  const web = await mkUser('web@x.com', { jobRole: 'web_developer' });
  const fresh = await kpi(actor, { name: 'Fresh KPI' });                                                     // no results yet... except the open one created at once
  await KpiPeriodResult.deleteMany({ definition: fresh._id });                                               // make it genuinely history-free
  const old = await kpi(actor, { name: 'Old KPI', defaultTarget: 9 });                                       // keeps its (open) result: has history

  const blocked = await api('DELETE', '/admin/job-roles/graphic_designer', actor, { reassignTo: 'web_developer' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'JOB_ROLE_HAS_KPI_HISTORY');
  assert.match(blocked.body.message, /Archive/);
  assert.ok(await JobRole.findOne({ key: 'graphic_designer' }));
  assert.equal((await KpiDefinition.findById(fresh._id)).jobRole, 'graphic_designer');                       // all-or-nothing: the fresh one was not moved either
  assert.equal((await User.findById(des._id)).jobRole, 'graphic_designer');

  await definitions.archive(actor, old._id, NOW);                                                            // archived KPIs keep their history
  const done = await api('DELETE', '/admin/job-roles/graphic_designer', actor, { reassignTo: 'web_developer' });
  assert.equal(done.status, 200);
  assert.equal((await KpiDefinition.findById(fresh._id)).jobRole, 'web_developer');                          // re-pointed
  assert.equal((await KpiDefinition.findById(old._id)).jobRole, 'web_developer');                            // archived: reference kept valid
  assert.equal((await KpiDefinition.findById(old._id)).isArchived, true);
  assert.equal((await User.findById(des._id)).jobRole, 'web_developer');
  // both web developers now own the moved KPI; nobody still holds an assignment to the removed role's KPI
  const owners = (await KpiAssignment.find({ definition: fresh._id, isActive: true })).map((a) => String(a.owner)).sort();
  assert.deepEqual(owners, [String(des._id), String(web._id)].sort());
  assert.equal(await KpiDefinition.countDocuments({ jobRole: 'graphic_designer' }), 0);

  // once moved, its new owners have open results, so it now counts as having history and is protected the same way
  await rejects(jobRoles.removeJobRole(actor, 'web_developer', { clear: true }), 409, /Archive/);

  // "clear" on a live KPI that has no results and nobody assigned just detaches it from the removed job role
  await jobRoles.createJobRole(actor, { name: 'Recruiter' });
  const lonely = await kpi(actor, { name: 'Hires made', jobRole: 'recruiter' });
  assert.equal(await KpiPeriodResult.countDocuments({ definition: lonely._id }), 0);
  const cleared = await jobRoles.removeJobRole(actor, 'recruiter', { clear: true });
  assert.equal(cleared.kpis, 1);
  assert.equal((await KpiDefinition.findById(lonely._id)).jobRole, null);
  assert.equal(await KpiDefinition.countDocuments({ jobRole: 'recruiter' }), 0);
});

test('job role operations never touch access-level roles, permissions or User.role', async () => {
  const actor = await boss();
  const sam = await mkUser('sam@x.com', { role: 'fte', permissions: ['leads.view', 'clients.edit'], jobRole: 'graphic_designer' });
  const roleBefore = await Role.find().lean();
  const userBefore = await User.findById(sam._id).lean();

  await jobRoles.createJobRole(actor, { name: 'HR Executive' });
  await jobRoles.renameJobRole(actor, 'graphic_designer', { name: 'Designer' });
  await jobRoles.removeJobRole(actor, 'graphic_designer', { reassignTo: 'hr_executive' });

  const userAfter = await User.findById(sam._id).lean();
  assert.equal(userAfter.role, userBefore.role);
  assert.deepEqual(userAfter.permissions, userBefore.permissions);
  assert.equal(userAfter.jobRole, 'hr_executive');                                                           // the only thing that changed
  assert.deepEqual(await Role.find().lean(), roleBefore);                                                    // the Role collection is untouched
});

test('who may do what: anyone signed in can read job roles; changing them needs users.edit (superadmin always)', async () => {
  const actor = await boss();
  const plain = await mkUser('plain@x.com', { permissions: [] });
  const viewer = await mkUser('viewer@x.com', { role: 'admin', permissions: ['users.view', 'users.create'] });
  const editor = await mkUser('editor@x.com', { role: 'admin', permissions: ['users.view', 'users.edit'] });

  assert.equal((await api('GET', '/admin/job-roles')).status, 401);
  for (const u of [plain, viewer, editor, actor]) {
    const list = await api('GET', '/admin/job-roles', u);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 7);
  }
  for (const u of [plain, viewer]) {
    assert.equal((await api('POST', '/admin/job-roles', u, { name: 'Hack' })).status, 403);
    assert.equal((await api('PUT', '/admin/job-roles/sde', u, { name: 'Hack' })).status, 403);
    assert.equal((await api('DELETE', '/admin/job-roles/sde', u, {})).status, 403);
  }
  assert.equal(await JobRole.countDocuments({ key: 'hack' }), 0);
  assert.equal((await JobRole.findOne({ key: 'sde' })).name, 'Software Development Engineer (SDE)');

  assert.equal((await api('POST', '/admin/job-roles', editor, { name: 'Recruiter' })).status, 201);
  assert.equal((await api('PUT', '/admin/job-roles/recruiter', editor, { name: 'Talent Recruiter' })).status, 200);
  assert.equal((await api('DELETE', '/admin/job-roles/recruiter', actor, {})).status, 200);
  assert.equal((await api('POST', '/admin/job-roles', actor, { name: '' })).status, 400);
  assert.equal((await api('POST', '/admin/job-roles', actor, {})).status, 400);
});

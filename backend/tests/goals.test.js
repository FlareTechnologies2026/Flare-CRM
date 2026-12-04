// Company and team goals (services/goals.js) against an in-memory MongoDB: validation and cycles, the KPI roll-up, check-ins
// and their reminder, closing, deleting, and the routes. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const goals = require('../services/goals');
const reminders = require('../services/kpi/reminders');
const Goal = require('../models/Goal');
const GoalCheckIn = require('../models/GoalCheckIn');
const KpiNotice = require('../models/KpiNotice');

const { mongoose, mkUser, clearAll, models } = fx;
const { KpiAssignment, KpiPeriodResult, KpiDefinition, AuditLog } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init(), KpiNotice.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => { await clearAll(); await Promise.all([Goal.deleteMany({}), GoalCheckIn.deleteMany({}), KpiNotice.deleteMany({})]); });

const NOW = new Date('2026-10-15T06:30:00Z');
const START = '2026-10-01T00:00:00+05:30';
const END = '2027-03-31T00:00:00+05:30';

async function world() {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const manager = await mkUser('mgr@x.com', { role: 'admin', permissions: ['kpis.manage'] });
  const ann = await mkUser('ann@x.com', { jobRole: 'social_media_manager', firstName: 'Ann' });
  const ben = await mkUser('ben@x.com', { jobRole: 'social_media_manager', firstName: 'Ben' });
  const posts = (await definitions.create(boss, {
    name: 'Posts', description: 'Why', source: 'manual', unit: 'count', direction: 'higher_is_better', accumulates: false,
    frequency: 'monthly', defaultTarget: 100, jobRole: 'social_media_manager'
  }, NOW)).definition;
  const enter = async (u, v) => results.addEntry(u, (await KpiAssignment.findOne({ owner: u._id, definition: posts._id }))._id, { value: v }, NOW);
  await enter(ann, 120); // on target
  await enter(ben, 50);  // well below
  return { boss, manager, ann, ben, posts };
}
const base = (over = {}) => ({ title: 'Grow retainers', level: 'company', startDate: START, endDate: END, ...over });

test('create: validated owner, dates, KPIs and parent; KPI results roll up; everyone can read', async () => {
  const { manager, ann, ben, posts } = await world();
  await assert.rejects(goals.create(manager, base({ owner: ann._id, endDate: START }), NOW), /end date must be after/);
  await assert.rejects(goals.create(manager, base({ owner: new mongoose.Types.ObjectId() }), NOW), /active owner/);
  await assert.rejects(goals.create(manager, base({ owner: ann._id, kpis: [new mongoose.Types.ObjectId()] }), NOW), /non-archived KPIs/);
  await assert.rejects(goals.create(manager, base({ owner: ann._id, level: 'team', jobRole: 'astronaut' }), NOW), /valid job role/);

  const company = await goals.create(manager, base({ owner: ann._id, kpis: [String(posts._id)] }), NOW);
  assert.deepEqual(company.rollup, { results: 2, good: 1, below: 1, awaiting: 0, progressPct: 50 });
  assert.deepEqual(company.kpiSummaries, [{ id: String(posts._id), name: 'Posts', results: 2, good: 1, below: 1, awaiting: 0 }]);
  assert.equal(company.kpiDetails[0].name, 'Posts');
  assert.deepEqual(company.kpiDetails[0].people.map((p) => [p.owner.firstName, p.status]).sort(), [['Ann', 'on_track'], ['Ben', 'off_track']]);
  const team = await goals.create(manager, base({ title: 'Social reach', level: 'team', jobRole: 'social_media_manager', owner: ben._id, parent: company.id }), NOW);
  assert.equal(team.parentGoal.title, 'Grow retainers');

  const seen = await goals.list(ben, {}, NOW);
  assert.deepEqual(seen.map((g) => g.title), ['Grow retainers', 'Social reach'], 'company goals first');
  assert.equal(seen[0].canManage, false);
  assert.equal(seen[0].kpiSummaries[0].name, 'Posts', 'the list carries KPI names for the map');
  assert.equal(seen[1].canAct, true, 'the owner can act on their goal');
  assert.equal((await goals.get(ben, company.id, NOW)).children[0].title, 'Social reach');
  assert.equal(await AuditLog.countDocuments({ entity: 'kpi', action: 'create', description: /Created the goal/ }), 2);

  await KpiDefinition.updateOne({ _id: posts._id }, { $set: { isArchived: true } });
  await assert.rejects(goals.create(manager, base({ owner: ann._id, kpis: [String(posts._id)] }), NOW), /non-archived KPIs/);
});

test('update: no cycles, closed goals are read-only; delete needs no sub-goals and removes check-ins', async () => {
  const { manager, ann } = await world();
  const a = await goals.create(manager, base({ owner: ann._id }), NOW);
  const b = await goals.create(manager, base({ title: 'B', owner: ann._id, parent: a.id }), NOW);
  const c = await goals.create(manager, base({ title: 'C', owner: ann._id, parent: b.id }), NOW);
  await assert.rejects(goals.update(manager, a.id, { parent: c.id }, NOW), /under itself/);
  await assert.rejects(goals.update(manager, a.id, { parent: a.id }, NOW), /under itself/);
  const moved = await goals.update(manager, c.id, { parent: a.id, title: 'C2' }, NOW);
  assert.deepEqual([moved.title, moved.parentGoal.title], ['C2', 'Grow retainers']);

  await assert.rejects(goals.remove(manager, a.id), /sub-goals first/);
  await goals.checkIn(ann, c.id, { status: 'caution', note: 'Slow start' }, NOW);
  await goals.remove(manager, c.id);
  assert.equal(await GoalCheckIn.countDocuments(), 0);
  await goals.close(ann, b.id, { status: 'dropped', note: '' }, NOW);
  await assert.rejects(goals.update(manager, b.id, { title: 'x' }, NOW), /closed goal cannot be edited/);
});

test('check-ins and closing: owner or KPI manager; a check-in is due after 30 days without one', async () => {
  const { manager, ann, ben } = await world();
  const g = await goals.create(manager, base({ owner: ann._id }), NOW);
  await assert.rejects(goals.checkIn(ben, g.id, { status: 'on_track', note: 'not mine' }, NOW), /goal owner or a KPI manager/);
  const after = await goals.checkIn(ann, g.id, { status: 'caution', note: 'Two retainers paused' }, NOW);
  assert.deepEqual([after.lastCheckIn.status, after.checkIns[0].note, after.checkIns[0].author.firstName], ['caution', 'Two retainers paused', 'Ann']);
  assert.equal(after.checkInDue, false);
  const later = new Date(NOW.getTime() + 31 * 86400000);
  assert.equal((await goals.get(ann, g.id, later)).checkInDue, true);
  await goals.checkIn(manager, g.id, { status: 'on_track', note: 'Recovered' }, later);
  assert.equal((await goals.get(ann, g.id, later)).checkInDue, false);

  await assert.rejects(goals.close(ben, g.id, { status: 'achieved' }, later), /goal owner or a KPI manager/);
  const closed = await goals.close(ann, g.id, { status: 'achieved', note: 'Hit 22%' }, later);
  assert.deepEqual([closed.status, closed.closingNote, closed.closedBy.firstName, closed.checkInDue], ['achieved', 'Hit 22%', 'Ann', false]);
  await assert.rejects(goals.close(manager, g.id, { status: 'missed' }, later), /already closed/);
  await assert.rejects(goals.checkIn(ann, g.id, { status: 'on_track', note: 'x' }, later), /closed/);
  assert.deepEqual((await goals.list(ann, { status: 'closed' }, later)).map((x) => x.title), ['Grow retainers']);
  assert.deepEqual(await goals.list(ann, {}, later), []);
});

test('reminders: the owner of a goal without a recent check-in is nudged once per episode', async () => {
  const { manager, ben } = await world();
  const g = await goals.create(manager, base({ title: 'Social reach', owner: ben._id }), new Date('2026-09-01T06:30:00Z'));
  await Goal.collection.updateOne({ _id: new mongoose.Types.ObjectId(g.id) }, { $set: { createdAt: new Date('2026-09-01T06:30:00Z') } }); // createdAt is immutable through Mongoose
  const sent = [];
  reminders.deps.send = async (m) => { sent.push(m); return { success: true }; };
  reminders.deps.pause = async () => {};
  const morning = new Date('2026-10-15T04:00:00Z'); // 09:30 IST, 44 days after creation
  await reminders.runKpiReminders({ now: morning });
  const mail = sent.find((m) => m.to === 'ben@x.com');
  assert.match(mail.text, /Goal check-in due:\n- Social reach: no check-in yet/);
  sent.length = 0;
  await reminders.runKpiReminders({ now: new Date('2026-10-16T04:00:00Z') });
  assert.equal(sent.filter((m) => /Goal check-in/.test(m.text)).length, 0, 'not repeated for the same episode');
});

test('HTTP: read for everyone, manage with kpis.manage, check-in/close by the owner, validated input', async () => {
  const { manager, ann, ben } = await world();
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/goals', require('../routes/goals'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/api/goals`;
  const t = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
  const call = (method, path, u, body) => fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(u ? { authorization: `Bearer ${t(u)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  try {
    assert.equal((await call('GET', '')).status, 401);
    assert.equal((await call('GET', '', ann)).status, 200);
    assert.equal((await call('GET', '?status=weird', ann)).status, 400);
    assert.equal((await call('GET', '/options', ann)).status, 403);
    assert.equal((await call('GET', '/options', manager)).status, 200);
    assert.equal((await call('POST', '', ann, base({ owner: String(ann._id) }))).status, 403);
    assert.equal((await call('POST', '', manager, base({ owner: String(ann._id), level: 'galaxy' }))).status, 400);
    assert.equal((await call('POST', '', manager, { title: 'No dates', level: 'company', owner: String(ann._id) })).status, 400);
    const made = await call('POST', '', manager, base({ owner: String(ann._id), status: 'achieved', createdBy: String(ben._id) }));
    assert.equal(made.status, 201);
    const g = (await made.json()).data;
    assert.equal(g.status, 'active', 'protected fields are stripped');

    assert.equal((await call('PUT', `/${g.id}`, ann, { title: 'x' })).status, 403);
    assert.equal((await call('POST', `/${g.id}/check-ins`, ann, { status: 'meh', note: 'x' })).status, 400);
    assert.equal((await call('POST', `/${g.id}/check-ins`, ann, { status: 'on_track', note: '' })).status, 400);
    assert.equal((await call('POST', `/${g.id}/check-ins`, ben, { status: 'on_track', note: 'x' })).status, 403);
    assert.equal((await call('POST', `/${g.id}/check-ins`, ann, { status: 'on_track', note: 'Good start' })).status, 201);
    assert.equal((await call('POST', `/${g.id}/close`, ann, { status: 'achieved' })).status, 200);
    assert.equal((await call('DELETE', `/${g.id}`, ann)).status, 403);
    assert.equal((await call('DELETE', `/${g.id}`, manager)).status, 200);
    assert.equal((await call('GET', `/${g.id}`, ann)).status, 404);
  } finally { srv.close(); }
});

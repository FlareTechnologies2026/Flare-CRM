// Retrospectives on periods that ended below target, and KPI chart events, against an in-memory MongoDB: who may write
// what and when, how they appear in the KPI read path and the detail page, the next monthly report, and the routes.
// Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const periods = require('../services/kpi/periods');
const retrospectives = require('../services/kpi/retrospectives');
const kpiEvents = require('../services/kpi/events');
const content = require('../services/monthlyReports/content');
const pdf = require('../services/monthlyReports/pdf');
const KpiEvent = require('../models/KpiEvent');

const { mongoose, mkUser, clearAll, models } = fx;
const { KpiAssignment, KpiPeriodResult, AuditLog } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => { await clearAll(); await KpiEvent.deleteMany({}); });

const OCT_NOW = new Date('2026-10-02T06:30:00Z');
const NOV_NOW = new Date('2026-11-02T06:30:00Z');
const OCT = periods.getPeriod('monthly', OCT_NOW);
const NOV = periods.getPeriod('monthly', NOV_NOW);

async function world() {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const manager = await mkUser('mgr@x.com', { role: 'admin', permissions: ['kpis.manage'] });
  const ann = await mkUser('ann@x.com', { jobRole: 'social_media_manager', firstName: 'Ann' });
  const ben = await mkUser('ben@x.com', { jobRole: 'social_media_manager', firstName: 'Ben' });
  const mk = (name) => definitions.create(boss, {
    name, description: 'Why', source: 'manual', unit: 'count', direction: 'higher_is_better', accumulates: false,
    frequency: 'monthly', defaultTarget: 100, jobRole: 'social_media_manager'
  }, OCT_NOW).then((r) => r.definition);
  const posts = await mk('Posts');
  const replies = await mk('Replies');
  const enter = async (u, def, v) => results.addEntry(u, (await KpiAssignment.findOne({ owner: u._id, definition: def._id }))._id, { value: v }, new Date('2026-10-20T06:30:00Z'));
  await enter(ann, posts, 40);   // missed
  await enter(ann, replies, 100); // achieved
  await results.closeDuePeriods(NOV_NOW);
  const resultOf = async (u, def) => KpiPeriodResult.findOne({ owner: u._id, definition: def._id, periodStart: OCT.start }).lean();
  return { boss, manager, ann, ben, posts, replies, missed: await resultOf(ann, posts), achieved: await resultOf(ann, replies) };
}

test('retrospectives: the owner (or a KPI manager) writes one on a period that ended below target; shown in the read path', async () => {
  const { manager, ann, ben, missed, achieved } = await world();
  assert.equal(missed.status, 'missed');

  const saved = await retrospectives.setRetrospective(ann, missed._id, { text: '  Two clients paused. Next: pipeline review on the 5th.  ' }, NOV_NOW);
  assert.equal(saved.retrospective.text, 'Two clients paused. Next: pipeline review on the 5th.');
  assert.equal(saved.retrospective.by.firstName, 'Ann');
  assert.equal(saved.canRetro, true);

  await assert.rejects(retrospectives.setRetrospective(ben, missed._id, { text: 'not mine' }, NOV_NOW), /your own KPIs/);
  await assert.rejects(retrospectives.setRetrospective(ann, achieved._id, { text: 'nothing to explain' }, NOV_NOW), /ended below target/);
  await assert.rejects(retrospectives.setRetrospective(ann, missed._id, { text: 'x'.repeat(501) }, NOV_NOW), /500 characters/);
  const open = await KpiPeriodResult.findOne({ owner: ann._id, periodStart: NOV.start }).lean()
    || await results.ensureResult(await KpiAssignment.findOne({ owner: ann._id, definition: missed.definition }).lean(), { frequency: 'monthly', tolerancePct: 10 }, NOV_NOW);
  await assert.rejects(retrospectives.setRetrospective(ann, open._id, { text: 'too soon' }, NOV_NOW), /ended below target/);

  const byManager = await retrospectives.setRetrospective(manager, missed._id, { text: 'Agreed: resourcing issue.' }, NOV_NOW);
  assert.equal(byManager.retrospective.text, 'Agreed: resourcing issue.');
  assert.equal(await AuditLog.countDocuments({ entity: 'kpi', action: 'update', description: /retrospective on "Posts" on behalf/ }), 1);

  const { rows } = await results.listForOwners({ ownerIds: [ann._id], frequency: 'monthly', date: OCT_NOW, now: NOV_NOW, viewer: ben });
  const row = rows.find((r) => r.definition.name === 'Posts');
  assert.equal(row.retrospective.text, 'Agreed: resourcing issue.');
  assert.equal(row.canRetro, false, 'someone else cannot write it');

  const cleared = await retrospectives.setRetrospective(ann, missed._id, { text: '' }, NOV_NOW);
  assert.equal(cleared.retrospective, null);
});

test('events: global and per-KPI markers, on the detail page for the history window only', async () => {
  const { boss, ann, posts, replies } = await world();
  await kpiEvents.create(boss, { title: 'Campaign launched', date: new Date('2026-10-12T00:00:00Z'), definition: posts._id });
  await kpiEvents.create(boss, { title: 'Diwali week', date: new Date('2026-11-09T00:00:00Z') });
  await kpiEvents.create(boss, { title: 'Replies only', date: new Date('2026-10-05T00:00:00Z'), definition: replies._id });
  await kpiEvents.create(boss, { title: 'Long ago', date: new Date('2024-01-05T00:00:00Z') });
  await assert.rejects(kpiEvents.create(boss, { title: 'x', date: new Date(), definition: new mongoose.Types.ObjectId() }), /KPI not found/);

  assert.deepEqual((await kpiEvents.list({ definitionId: posts._id })).map((e) => e.title), ['Long ago', 'Campaign launched', 'Diwali week']);
  const a = await KpiAssignment.findOne({ owner: ann._id, definition: posts._id });
  const detail = await results.assignmentDetail(ann, a._id, { history: 3 }, NOV_NOW);
  assert.deepEqual(detail.events.map((e) => e.title), ['Campaign launched', 'Diwali week'], 'within the last 3 periods, this KPI or all KPIs');
  assert.equal(detail.events[1].definition, null);

  const removed = await kpiEvents.remove(boss, detail.events[0].id);
  assert.equal(removed.title, 'Campaign launched');
  await assert.rejects(kpiEvents.remove(boss, detail.events[0].id), /not found/);
  assert.equal(await AuditLog.countDocuments({ entity: 'kpi', action: 'create', description: /KPI event/ }), 4);
});

test('the monthly report carries notes on periods that ended this month or last month', async () => {
  const { ann, missed } = await world();
  await retrospectives.setRetrospective(ann, missed._id, { text: 'Two clients paused.' }, NOV_NOW);
  const row = { user: String(ann._id), firstName: 'Ann', lastName: 'ann', score: 70, rank: 1, eligible: true, kpisScored: 2, kpisTotal: 2, kpis: [] };
  const history = [{ monthKey: NOV.key, periodStart: NOV.start, rows: [row], pointsCap: 120, minScoredKpis: 2 }];
  const data = await content.employeeReportData({ month: NOV, row, history, jobRoleLabel: 'Social Media Manager', now: new Date('2026-12-01T00:00:00Z') });
  assert.deepEqual(data.notes.map((n) => [n.kpi, n.period, n.status, n.text]), [['Posts', 'October 2026', 'missed', 'Two clients paused.']]);
  const buffer = await pdf.renderEmployeeReport(data);
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');

  const dec = periods.getPeriod('monthly', new Date('2026-12-10T00:00:00Z'));
  const later = await content.employeeReportData({ month: dec, row, history: [{ ...history[0], monthKey: dec.key, periodStart: dec.start }], now: new Date('2027-01-01T00:00:00Z') });
  assert.deepEqual(later.notes, [], 'two months later it is no longer repeated');
});

test('HTTP: retrospectives for any signed-in user (rules in the service); events read by all, managed with kpis.manage', async () => {
  const { manager, ann, ben, missed, posts } = await world();
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/kpis', require('../routes/kpis'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api/kpis`;
  const t = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
  const call = (method, url, u, body) => fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(u ? { authorization: `Bearer ${t(u)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  try {
    assert.equal((await call('PUT', `/results/${missed._id}/retrospective`, null, { text: 'x' })).status, 401);
    assert.equal((await call('PUT', `/results/${missed._id}/retrospective`, ann, {})).status, 400);
    assert.equal((await call('PUT', `/results/${missed._id}/retrospective`, ben, { text: 'x' })).status, 403);
    const ok = await call('PUT', `/results/${missed._id}/retrospective`, ann, { text: 'Paused campaigns', by: String(ben._id) });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).data.retrospective.by.firstName, 'Ann', 'the author is always the caller');

    assert.equal((await call('POST', '/events', ann, { title: 'x', date: '2026-10-10' })).status, 403);
    assert.equal((await call('POST', '/events', manager, { title: '', date: '2026-10-10' })).status, 400);
    assert.equal((await call('POST', '/events', manager, { title: 'Launch', date: 'yesterday' })).status, 400);
    const made = await call('POST', '/events', manager, { title: 'Launch', date: '2026-10-10T00:00:00+05:30', definition: String(posts._id) });
    assert.equal(made.status, 201);
    const ev = (await made.json()).data;
    const listed = await call('GET', `/events?definition=${posts._id}`, ann);
    assert.deepEqual((await listed.json()).data.map((e) => e.title), ['Launch']);
    assert.equal((await call('GET', '/events?definition=nope', ann)).status, 400);
    assert.equal((await call('DELETE', `/events/${ev.id}`, ann)).status, 403);
    assert.equal((await call('DELETE', `/events/${ev.id}`, manager)).status, 200);
  } finally { srv.close(); }
});

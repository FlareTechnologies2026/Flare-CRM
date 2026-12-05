// Client KPIs (services/clientKpis.js) against an in-memory MongoDB: the automatic metrics from a client's boards, live
// and frozen results, manual values by the account manager, targets and archiving, the client monthly report, and the
// routes' permissions. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');
const periods = require('../services/kpi/periods');
const clientKpis = require('../services/clientKpis');
const content = require('../services/monthlyReports/content');
const pdf = require('../services/monthlyReports/pdf');
const Client = require('../models/Client');
const ClientKpi = require('../models/ClientKpi');
const ClientKpiResult = require('../models/ClientKpiResult');

const { mongoose, mkUser, mkBoard, mkCard, mkCompletion, clearAll, models } = fx;
const { AuditLog, Card } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await ClientKpiResult.init();
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => { await clearAll(); await Promise.all([Client.deleteMany({}), ClientKpi.deleteMany({}), ClientKpiResult.deleteMany({})]); });

const CREATED = new Date('2026-10-01T00:00:00Z');   // 1 Oct, 05:30 IST
const NOW = new Date('2026-10-20T06:30:00Z');
const NOV = new Date('2026-11-02T06:30:00Z');
const OCT = periods.getPeriod('monthly', NOW);
const at = (iso) => new Date(iso);

async function world() {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const am = await mkUser('am@x.com', { firstName: 'Amy', permissions: ['clients.view'] });
  const viewer = await mkUser('view@x.com', { permissions: ['clients.view'] });
  const editor = await mkUser('edit@x.com', { permissions: ['clients.view', 'clients.edit'] });
  const acme = await Client.create({ companyName: 'Acme Retail', accountManager: am._id, contacts: [{ firstName: 'Cleo', lastName: 'C', email: 'cleo@acme.test', isPrimary: true }] });
  const other = await Client.create({ companyName: 'Other Co' });
  const board = await mkBoard({ name: 'Acme site', client: acme._id });
  const otherBoard = await mkBoard({ name: 'Other', client: other._id });
  await mkCompletion([am], at('2026-10-05T06:00:00Z'), at('2026-10-06T06:00:00Z'), { board: board._id });  // on time
  await mkCompletion([am], at('2026-10-09T06:00:00Z'), at('2026-10-07T06:00:00Z'), { board: board._id });  // late
  await mkCompletion([am], at('2026-10-10T06:00:00Z'), null, { board: board._id });                         // no due date
  await mkCompletion([am], at('2026-10-11T06:00:00Z'), at('2026-10-12T06:00:00Z'), { board: otherBoard._id }); // another client
  await mkCompletion([am], at('2026-09-20T06:00:00Z'), at('2026-09-21T06:00:00Z'), { board: board._id });  // September
  await mkCard(board, [am], { title: 'Overdue', deadline: at('2026-10-15T06:00:00Z') });
  await mkCard(board, [am], { title: 'Later', deadline: at('2026-11-15T06:00:00Z') });
  await mkCard(board, [am], { title: 'Done', deadline: at('2026-10-15T06:00:00Z'), doneAt: at('2026-10-14T06:00:00Z') });
  const mk = (input) => clientKpis.create(editor, { client: String(acme._id), ...input }, CREATED);
  return { boss, am, viewer, editor, acme, other, board, mk };
}

test('automatic metrics come from the client\'s boards only, for the period', async () => {
  const { acme } = await world();
  assert.equal(await clientKpis.computeAuto('tasks_completed', acme._id, OCT.start, OCT.end, NOW), 3);
  assert.equal(await clientKpis.computeAuto('tasks_completed', acme._id, OCT.start, OCT.end, at('2026-10-08T00:00:00Z')), 1, 'only up to now');
  assert.equal(await clientKpis.computeAuto('on_time_rate', acme._id, OCT.start, OCT.end, NOW), 50);
  assert.equal(await clientKpis.computeAuto('overdue_open', acme._id, OCT.start, OCT.end, NOW), 1);
  const empty = await Client.create({ companyName: 'Empty' });
  assert.equal(await clientKpis.computeAuto('on_time_rate', empty._id, OCT.start, OCT.end, NOW), null, 'nothing to judge');
  assert.equal(await clientKpis.computeAuto('tasks_completed', empty._id, OCT.start, OCT.end, NOW), 0);
});

test('create, list live results with status, close the period, then last period shows the frozen outcome', async () => {
  const { viewer, acme, mk } = await world();
  const onTime = await mk({ name: 'On-time delivery', source: 'auto', metricKey: 'on_time_rate', target: 90 });
  assert.deepEqual([onTime.unit, onTime.direction, onTime.accumulates], ['percent', 'higher_is_better', false], 'taken from the catalogue');
  await mk({ name: 'Overdue', source: 'auto', metricKey: 'overdue_open', target: 0 });
  await assert.rejects(mk({ name: 'X', source: 'auto', metricKey: 'nope' }), /what to measure/);
  await assert.rejects(mk({ name: 'X', source: 'manual' }), /unit, direction/);
  assert.equal(await AuditLog.countDocuments({ entity: 'client', action: 'create', entityId: acme._id }), 2);

  const listed = await clientKpis.listForClient(viewer, acme._id, {}, NOW);
  assert.equal(listed.canManage, false);
  assert.equal(listed.canEnter, false);
  const rate = listed.kpis.find((k) => k.name === 'On-time delivery');
  assert.deepEqual([rate.current.actual, rate.current.status, rate.current.period.key], [50, 'off_track', '2026-10']);
  assert.equal(listed.kpis.find((k) => k.name === 'Overdue').current.status, 'off_track');

  assert.deepEqual(await clientKpis.closeDuePeriods(NOV), { closed: 2, skipped: 0 });
  assert.deepEqual(await clientKpis.closeDuePeriods(NOV), { closed: 0, skipped: 0 }, 'idempotent');
  const frozen = await ClientKpiResult.findOne({ clientKpi: onTime.id, periodStart: OCT.start }).lean();
  assert.deepEqual([frozen.state, frozen.actual, frozen.status], ['closed', 50, 'missed']);
  await Card.updateMany({}, { $set: { doneAt: at('2026-11-01T00:00:00Z') } }); // later changes don't move a frozen result
  const nov = await clientKpis.listForClient(viewer, acme._id, {}, NOV);
  const r2 = nov.kpis.find((k) => k.name === 'On-time delivery');
  assert.deepEqual([r2.previous.period.key, r2.previous.actual, r2.previous.status], ['2026-10', 50, 'missed']);
  assert.equal(r2.current.period.key, '2026-11');
});

test('manual values: the account manager or clients.edit, validated; targets apply to the open period; archiving', async () => {
  const { am, viewer, editor, acme, mk } = await world();
  const csat = await mk({ name: 'Client satisfaction', source: 'manual', unit: 'number', direction: 'higher_is_better', accumulates: false, target: 8 });
  const auto = await mk({ name: 'Tasks', source: 'auto', metricKey: 'tasks_completed', target: 10 });

  const saved = await clientKpis.addEntry(am, csat.id, { value: 9, note: 'Call on the 18th' }, NOW);
  assert.deepEqual([saved.actual, saved.status], [9, 'on_track']);
  await assert.rejects(clientKpis.addEntry(viewer, csat.id, { value: 5 }, NOW), /account manager/);
  await assert.rejects(clientKpis.addEntry(editor, auto.id, { value: 5 }, NOW), /automatically/);
  await assert.rejects(clientKpis.addEntry(am, csat.id, { value: 5, periodStart: '2026-12-01T00:00:00Z' }, NOW), /hasn't started/);
  await assert.rejects(clientKpis.addEntry(am, csat.id, { value: 5, periodStart: '2026-09-01T00:00:00Z' }, NOW), /did not exist/);
  await assert.rejects(clientKpis.addEntry(am, csat.id, { value: 7.5, periodStart: OCT.start.toISOString() }, at('2026-11-20T00:00:00Z')), /Updates for this period are closed/);
  const corrected = await clientKpis.addEntry(editor, csat.id, { value: 7.5, periodStart: OCT.start.toISOString() }, at('2026-11-20T00:00:00Z')); // within the 10% tolerance of 8
  assert.deepEqual([corrected.state, corrected.status], ['closed', 'partial'], 'a late correction settles the ended period');

  const detail = await clientKpis.detail(viewer, csat.id, NOW);
  assert.equal(detail.history.length, 1);
  await clientKpis.update(editor, auto.id, { target: 2, name: 'Tasks delivered' }, NOW);
  const after = await clientKpis.listForClient(editor, acme._id, {}, NOW);
  const tasks = after.kpis.find((k) => k.name === 'Tasks delivered');
  assert.deepEqual([tasks.target, tasks.current.target, tasks.current.status], [2, 2, 'achieved']);

  await clientKpis.setArchived(editor, auto.id, true, NOW);
  assert.deepEqual((await clientKpis.listForClient(editor, acme._id, {}, NOW)).kpis.map((k) => k.name), ['Client satisfaction']);
  assert.deepEqual((await clientKpis.listForClient(editor, acme._id, { archived: true }, NOW)).kpis.map((k) => k.name), ['Tasks delivered']);
  await assert.rejects(clientKpis.addEntry(editor, (await clientKpis.setArchived(editor, csat.id, true, NOW)).id, { value: 1 }, NOW), /archived/);
});

test('the client monthly report lists the KPIs of periods that ended in the month', async () => {
  const { acme, mk } = await world();
  await mk({ name: 'On-time delivery', source: 'auto', metricKey: 'on_time_rate', target: 90 });
  await clientKpis.closeDuePeriods(NOV);
  const data = await content.clientReportData({ month: OCT, client: await Client.findById(acme._id).lean(), now: NOV });
  assert.deepEqual(data.kpis.map((k) => [k.name, k.period, k.target, k.actual, k.status]), [['On-time delivery', 'October 2026', 90, 50, 'missed']]);
  assert.equal((await pdf.renderClientReport(data)).subarray(0, 5).toString(), '%PDF-');

  const idle = await Client.create({ companyName: 'Only KPIs' });
  await clientKpis.create(await mkUser('e2@x.com', { role: 'superadmin' }), { client: String(idle._id), name: 'CSAT', source: 'manual', unit: 'number', direction: 'higher_is_better', accumulates: false }, CREATED);
  await clientKpis.closeDuePeriods(NOV);
  const onlyKpis = await content.clientReportData({ month: OCT, client: await Client.findById(idle._id).lean(), now: NOV });
  assert.ok(onlyKpis, 'a client with KPIs but no board work still gets a report');
  assert.equal(onlyKpis.kpis[0].status, 'not_reported', 'a manual KPI nobody entered, like employee KPIs');
});

test('HTTP: clients.view to read, clients.edit to manage, reports.view for the overview; validated input', async () => {
  const { am, viewer, editor, acme, mk } = await world();
  const csat = await mk({ name: 'CSAT', source: 'manual', unit: 'number', direction: 'higher_is_better', accumulates: false, target: 8 });
  const nobody = await mkUser('nobody@x.com', { permissions: [] });
  const reporter = await mkUser('rep@x.com', { permissions: ['clients.view', 'reports.view'] });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/client-kpis', require('../routes/clientKpis'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/api/client-kpis`;
  const t = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
  const call = (method, path, u, body) => fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(u ? { authorization: `Bearer ${t(u)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  try {
    assert.equal((await call('GET', `?client=${acme._id}`)).status, 401);
    assert.equal((await call('GET', `?client=${acme._id}`, nobody)).status, 403);
    assert.equal((await call('GET', '', viewer)).status, 400, 'the client is required');
    assert.equal((await call('GET', `?client=${acme._id}`, viewer)).status, 200);
    assert.equal((await call('GET', '/meta', viewer)).status, 200);
    assert.equal((await call('GET', '/overview', viewer)).status, 403);
    const ov = await call('GET', '/overview', reporter);
    assert.equal(ov.status, 200);
    assert.equal((await ov.json()).data[0].client.name, 'Acme Retail');

    assert.equal((await call('POST', '', viewer, { client: String(acme._id), name: 'X', source: 'auto', metricKey: 'tasks_completed' })).status, 403);
    assert.equal((await call('POST', '', editor, { client: String(acme._id), name: 'X', source: 'auto', metricKey: 'tasks_completed', frequency: 'weekly' })).status, 400);
    assert.equal((await call('POST', '', editor, { client: String(acme._id), name: 'X', source: 'auto', metricKey: 'tasks_completed' })).status, 201);
    assert.equal((await call('PUT', `/${csat.id}`, editor, { source: 'auto' })).status, 400, 'how it is measured cannot be changed');
    assert.equal((await call('PUT', `/${csat.id}`, viewer, { target: 9 })).status, 403);
    assert.equal((await call('POST', `/${csat.id}/entries`, am, { value: 'lots' })).status, 400);
    assert.equal((await call('POST', `/${csat.id}/entries`, viewer, { value: 8 })).status, 403);
    assert.equal((await call('POST', `/${csat.id}/entries`, am, { value: 8 })).status, 201, 'the account manager enters values');
    assert.equal((await call('POST', `/${csat.id}/archive`, am)).status, 403);
    assert.equal((await call('POST', `/${csat.id}/archive`, editor)).status, 200);
  } finally { srv.close(); }
});

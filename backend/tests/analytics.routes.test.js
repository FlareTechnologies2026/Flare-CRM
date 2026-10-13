// /api/team and the analytics reports over HTTP: permissions, scope, validation and payload shape.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const definitions = require('../services/kpi/definitions');
const periods = require('../services/kpi/periods');

const { mongoose, mkUser, mkBoard, mkCard, mkCompletion, clearAll, models } = fx;
const { KpiAssignment, KpiPeriodResult } = models;

let mongod;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init(), models.CardCompletion.init()]);
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/team', require('../routes/team'));
  app.use('/api/reports', require('../routes/reports'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(clearAll);

const NOW = new Date('2026-10-15T06:30:00Z');
const DATE = '2026-10-15T06:30:00Z';
const OCT_KEY = periods.getPeriod('monthly', NOW).key;
const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
const api = async (url, user) => {
  const res = await fetch(base + url, { headers: user ? { authorization: `Bearer ${token(user)}` } : {} });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
};

const ALL_REPORT_PERMS = ['team.view', 'kpis.view_all', 'reports.view', 'reports.export', 'boards.view', 'leads.view'];

// A boss, a PM who manages one project, two designers (one on that project), plus accounts with partial permissions
async function world() {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const pm = await mkUser('pm@x.com', { role: 'admin', firstName: 'Pia', permissions: ALL_REPORT_PERMS });
  const noKpi = await mkUser('nokpi@x.com', { role: 'admin', permissions: ['team.view', 'reports.view'] });
  const plain = await mkUser('plain@x.com', { permissions: [] });
  const d1 = await mkUser('d1@x.com', { jobRole: 'graphic_designer', firstName: 'Dina' });
  const d2 = await mkUser('d2@x.com', { jobRole: 'graphic_designer', firstName: 'Omar' });
  const gone = await mkUser('gone@x.com', { jobRole: 'graphic_designer', isActive: false });
  const bot = await mkUser('bot@x.com', { jobRole: 'graphic_designer', isServiceAccount: true });
  const project = await mkBoard({ members: [{ user: pm, role: 'admin' }, d1] });
  await mkCard(project, [d1], { deadline: new Date('2020-01-01T00:00:00Z') });
  const def = (await definitions.create(boss, {
    name: 'Cards completed', description: 'Steady delivery', source: 'auto', metricKey: 'cards_completed', frequency: 'monthly', defaultTarget: 5, jobRole: 'graphic_designer'
  }, NOW)).definition;
  await mkCompletion([d1], new Date('2026-10-05T10:00:00Z'));
  return { boss, pm, noKpi, plain, d1, d2, gone, bot, project, def };
}

test('/api/team requires team.view; KPI data needs kpis.view_all; superadmin passes', async () => {
  const w = await world();
  assert.equal((await api('/team/overview')).status, 401);
  assert.equal((await api('/team/overview', w.plain)).status, 403);
  assert.equal((await api('/team/members', w.plain)).status, 403);

  const noKpi = await api('/team/overview', w.noKpi);
  assert.equal(noKpi.status, 200);
  assert.equal(noKpi.body.data.kpiAccess, false);
  assert.equal(noKpi.body.data.summary.kpis, null);
  assert.ok(noKpi.body.data.people.length > 0);
  assert.ok(noKpi.body.data.people.every((p) => p.kpi === null));
  assert.ok(noKpi.body.data.people.every((p) => 'openCards' in p.work));

  const pm = await api('/team/overview?scope=all', w.pm);
  assert.equal(pm.body.data.kpiAccess, true);
  assert.ok(pm.body.data.people.some((p) => p.kpi && p.kpi.counts.total > 0));
  assert.equal((await api('/team/overview', w.boss)).status, 200);
});

test('scope: my_boards by default for a board admin, everyone otherwise; inactive and service accounts never appear', async () => {
  const w = await world();
  const mine = await api('/team/overview', w.pm);
  assert.equal(mine.body.data.scope.available, true);
  assert.equal(mine.body.data.scope.applied, 'my_boards');
  const ids = mine.body.data.people.map((p) => p.user._id);
  assert.ok(ids.includes(String(w.d1._id)) && ids.includes(String(w.pm._id)));
  assert.ok(!ids.includes(String(w.d2._id)));

  const all = (await api('/team/overview?scope=all', w.pm)).body.data.people.map((p) => p.user._id);
  assert.ok(all.includes(String(w.d2._id)));
  assert.ok(!all.includes(String(w.gone._id)) && !all.includes(String(w.bot._id)));

  const nobody = await api('/team/overview', w.noKpi);                      // administers no board: falls back to everyone
  assert.equal(nobody.body.data.scope.available, false);
  assert.equal(nobody.body.data.scope.applied, 'all');
  const forced = await api('/team/overview?scope=my_boards', w.noKpi);
  assert.equal(forced.body.data.people.length, 0);
});

test('overview: missing data never counts as below target; the status filter narrows people but not the summary; filters validate', async () => {
  const w = await world();
  const all = (await api(`/team/overview?scope=all&jobRole=graphic_designer`, w.pm)).body.data;
  const d2 = all.people.find((p) => p.user._id === String(w.d2._id));
  assert.ok(d2.kpi.counts.below + d2.kpi.counts.good + d2.kpi.counts.awaiting + d2.kpi.counts.notEvaluable + d2.kpi.counts.unavailable === d2.kpi.counts.total);
  assert.equal(d2.kpi.counts.awaiting, 0);                                   // automatic KPIs are never "awaiting"

  const filtered = (await api('/team/overview?scope=all&jobRole=graphic_designer&status=attention', w.pm)).body.data;
  assert.equal(filtered.summary.people, all.summary.people);
  assert.deepEqual(filtered.summary.kpis, all.summary.kpis);
  assert.ok(filtered.people.length <= all.people.length);

  const byName = (await api('/team/overview?scope=all&q=dina', w.pm)).body.data.people;
  assert.deepEqual(byName.map((p) => p.user.firstName), ['Dina']);

  assert.equal((await api('/team/overview?mode=period', w.pm)).status, 400);                // frequency required
  assert.equal((await api('/team/overview?mode=period&frequency=yearly', w.pm)).status, 400);
  assert.equal((await api('/team/overview?status=winning', w.pm)).status, 400);
  assert.equal((await api(`/team/overview?mode=period&frequency=monthly&date=${DATE}`, w.pm)).body.data.periods.monthly.key, OCT_KEY);
});

test('directory: safe fields only; person page: 404 for inactive and service accounts, 400 for a bad id', async () => {
  const w = await world();
  const dir = await api('/team/members', w.noKpi);
  assert.equal(dir.status, 200);
  const raw = JSON.stringify(dir.body);
  assert.ok(!raw.includes('password') && !raw.includes('hourlyRate') && !raw.includes('resetPassword'));
  assert.ok(!dir.body.data.some((u) => u.isActive === false));
  assert.ok(!dir.body.data.some((u) => String(u._id) === String(w.bot._id)));

  assert.equal((await api(`/team/members/${w.gone._id}`, w.pm)).status, 404);
  assert.equal((await api(`/team/members/${w.bot._id}`, w.pm)).status, 404);
  assert.equal((await api('/team/members/not-an-id', w.pm)).status, 400);
});

test('person page: KPI rows, previous-period comparison and a status strip for viewers with view_all; none without', async () => {
  const w = await world();
  const res = await api(`/team/members/${w.d1._id}?mode=period&frequency=monthly&date=${DATE}`, w.pm);
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.equal(d.kpi.rows.length, 1);
  const id = d.kpi.rows[0].assignmentId;
  assert.equal(d.kpi.rows[0].actual, 1);
  assert.equal(d.kpi.comparisons[id].prev, null);                             // no September result: "not assigned"
  assert.equal(d.kpi.strips[id].cells.length, 6);
  assert.equal(d.kpi.strips[id].cells[5].kind, 'result');
  assert.ok(['not_assigned', 'before_history'].includes(d.kpi.strips[id].cells[4].kind));
  assert.equal(d.work.overdueCards.length, 1);
  assert.equal(d.work.boards.length, 1);

  const lim = await api(`/team/members/${w.d1._id}`, w.noKpi);
  assert.equal(lim.status, 200);
  assert.equal(lim.body.data.kpi, null);
  assert.equal(lim.body.data.kpiAccess, false);
  assert.ok(lim.body.data.work);
});

test('KPI reports need reports.view AND kpis.view_all; delivery needs boards.view; leads needs leads.view; CSV needs reports.export', async () => {
  const w = await world();
  const paths = ['/reports/kpi/review', '/reports/kpi/trends', '/reports/kpi/completeness'];
  for (const p of paths) {
    assert.equal((await api(p)).status, 401);
    assert.equal((await api(p, w.plain)).status, 403);
    const noView = await api(p, w.noKpi);                                     // has reports.view but not view_all
    assert.equal(noView.status, 403);
    assert.match(noView.body.message, /everyone's KPIs/);
    assert.equal((await api(p, w.pm)).status, 200);
    assert.equal((await api(p, w.boss)).status, 200);
  }
  assert.equal((await api('/reports/delivery', w.noKpi)).status, 403);         // reports.view but no boards.view
  assert.equal((await api('/reports/leads', w.noKpi)).status, 403);
  assert.equal((await api('/reports/delivery', w.pm)).status, 200);
  assert.equal((await api('/reports/leads', w.pm)).status, 200);

  const viewOnly = await mkUser('viewonly@x.com', { role: 'admin', permissions: ['reports.view', 'kpis.view_all'] });
  assert.equal((await api('/reports/kpi/review.csv', viewOnly)).status, 403);
  const csv = await api(`/reports/kpi/review.csv?date=${DATE}`, w.pm);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), new RegExp(`kpi-review_${OCT_KEY}\\.csv`));
  assert.match(csv.body.split('\n')[0], /^Period,Person,Job role,KPI,Unit,Target,Actual,Status,Previous target,Previous actual,Previous status,Change$/);
  assert.match(csv.body, /Cards completed/);
});

test('KPI review: defaults to the last closed period, status filter leaves the summary alone, bad input is a 400, an inactive owner is empty', async () => {
  const w = await world();
  const def = await api('/reports/kpi/review', w.pm);
  assert.equal(def.body.data.period.key, periods.shiftPeriod('monthly', new Date(), -1).key);
  assert.equal(def.body.data.live, false);

  const full = (await api(`/reports/kpi/review?date=${DATE}`, w.pm)).body.data;
  assert.equal(full.period.key, OCT_KEY);
  assert.equal(full.live, periods.getPeriod('monthly', new Date()).key === OCT_KEY);
  assert.equal(full.groups.length, 1);
  assert.equal(full.groups[0].method, 'sum');
  assert.equal(full.groups[0].rows.length, 2);                                 // both active designers
  assert.ok(full.groups[0].rows.every((r) => 'row' in r && 'comparison' in r));
  assert.equal(full.availableDefinitions.length, 1);

  const narrowed = (await api(`/reports/kpi/review?date=${DATE}&status=awaiting`, w.pm)).body.data;
  assert.deepEqual(narrowed.summary, full.summary);
  assert.equal(narrowed.groups.length, 0);                                      // nothing awaiting: group dropped

  assert.equal((await api('/reports/kpi/review?frequency=yearly', w.pm)).status, 400);
  assert.equal((await api('/reports/kpi/review?owner=xyz', w.pm)).status, 400);
  assert.equal((await api('/reports/kpi/review?date=not-a-date', w.pm)).status, 400);
  const inactive = await api(`/reports/kpi/review?owner=${w.gone._id}&date=${DATE}`, w.pm);
  assert.equal(inactive.status, 200);
  assert.equal(inactive.body.data.groups.length, 0);
});

test('KPI trends fall back to the first KPI of the frequency and say so; with none, they are empty; periods are clamped', async () => {
  const w = await world();
  const t = (await api(`/reports/kpi/trends?date=${DATE}`, w.pm)).body.data;
  assert.equal(t.applied.defaulted, true);
  assert.equal(t.applied.definition, String(w.def._id));
  assert.equal(t.perPeriod.length, 6);
  assert.equal(t.perPeriod[5].period.key, OCT_KEY);                             // oldest -> newest
  assert.equal(t.grid.rows.length, 2);
  assert.equal(t.perPeriod[5].aggregate.method, 'sum');

  assert.equal((await api(`/reports/kpi/trends?date=${DATE}&periods=99`, w.pm)).body.data.perPeriod.length, 12);
  assert.equal((await api(`/reports/kpi/trends?date=${DATE}&periods=1`, w.pm)).body.data.perPeriod.length, 2);

  const weekly = (await api(`/reports/kpi/trends?frequency=weekly&date=${DATE}`, w.pm)).body.data;
  assert.deepEqual(weekly.availableDefinitions, []);
  assert.equal(weekly.perPeriod.length, 0);
});

test('delivery and lead flow return the period and honour filters', async () => {
  const w = await world();
  const del = (await api(`/reports/delivery?date=${DATE}`, w.pm)).body.data;
  assert.equal(del.period.key, OCT_KEY);
  assert.ok(Array.isArray(del.byBoard) && Array.isArray(del.byPerson));
  assert.equal((await api('/reports/delivery?board=xyz', w.pm)).status, 400);
  const inactiveOwner = (await api(`/reports/delivery?owner=${w.gone._id}`, w.pm)).body.data;
  assert.deepEqual([inactiveOwner.byBoard, inactiveOwner.byPerson, inactiveOwner.overdueNow], [[], [], []]);

  const leads = (await api(`/reports/leads?date=${DATE}`, w.pm)).body.data;
  assert.equal(leads.created.total, 0);
  assert.equal(leads.previousPeriod.key, periods.shiftPeriod('monthly', NOW, -1).key);
});

test('update completeness lists people with manual KPIs by period', async () => {
  const w = await world();
  await definitions.create(w.boss, {
    name: 'Posts published', description: 'Keeps channels active', source: 'manual', unit: 'count', direction: 'higher_is_better',
    accumulates: true, frequency: 'monthly', defaultTarget: 20, jobRole: 'graphic_designer'
  }, NOW);
  const c = (await api(`/reports/kpi/completeness?date=${DATE}&periods=3`, w.pm)).body.data;
  assert.equal(c.periods.length, 3);
  assert.equal(c.rows.length, 2);
  assert.ok(c.rows.every((r) => r.cells.length === 3));
  assert.equal(c.rows[0].cells[2].pending, 1);                                   // October is still open with no entry
  assert.equal(c.summary.of, 0);
});

// ---- query budgets: round trips must not grow with headcount ---------------------------------------------------------------
async function countQueries(fn) {
  let n = 0;
  mongoose.set('debug', (coll, method) => { n += 1; if (process.env.SHOW_QUERIES) console.log('  q', coll, method); });
  try { await fn(); } finally { mongoose.set('debug', false); }
  return n;
}

test('query budgets: Team overview, person page and each report stay within a fixed number of round trips', async () => {
  const w = await world();
  for (let i = 0; i < 12; i += 1) await mkUser(`extra${i}@x.com`, { jobRole: 'graphic_designer' }); // more people must not mean more queries
  await definitions.create(w.boss, { name: 'Overdue', description: 'x', source: 'auto', metricKey: 'cards_overdue_open', frequency: 'monthly', defaultTarget: 0, direction: 'lower_is_better', jobRole: 'graphic_designer' }, NOW);

  const budget = {
    overview: await countQueries(() => api('/team/overview?scope=all', w.pm)),
    person: await countQueries(() => api(`/team/members/${w.d1._id}`, w.pm)),
    review: await countQueries(() => api(`/reports/kpi/review?date=${DATE}`, w.pm)),
    trends: await countQueries(() => api(`/reports/kpi/trends?date=${DATE}`, w.pm)),
    completeness: await countQueries(() => api(`/reports/kpi/completeness?date=${DATE}`, w.pm)),
    delivery: await countQueries(() => api(`/reports/delivery?date=${DATE}`, w.pm)),
    leads: await countQueries(() => api(`/reports/leads?date=${DATE}`, w.pm))
  };
  console.log('query counts:', JSON.stringify(budget));
  // ceilings include the two lookups of archived boards and lists made by every open-card query (services/boards/queries.js)
  assert.ok(budget.overview <= 22, `overview used ${budget.overview} queries`);
  assert.ok(budget.person <= 32, `person page used ${budget.person} queries`);
  for (const k of ['review', 'trends', 'completeness', 'delivery', 'leads']) assert.ok(budget[k] <= 16, `${k} used ${budget[k]} queries`);
});

test('the old my_projects scope name still works as an alias for my_boards', async () => {
  const w = await world();
  const r = await api('/team/overview?scope=my_projects', w.pm);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.scope.applied, 'my_boards');
});

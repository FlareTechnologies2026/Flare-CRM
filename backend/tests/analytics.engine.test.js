// KPI engine extensions used by Team and Reports: failure isolation ("unavailable"), the ranged read path and
// historyStart, all against an in-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const periods = require('../services/kpi/periods');
const { CATALOGUE } = require('../services/kpi/metrics');

const { mongoose, mkUser, mkCompletion, clearAll, models } = fx;
const { KpiAssignment, KpiPeriodResult } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init(), models.CardCompletion.init()]);
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(clearAll);

const NOW = new Date('2026-10-15T06:30:00Z');
const NOV = new Date('2026-11-01T19:00:00Z');
const OCT = periods.getPeriod('monthly', NOW);
const boss = () => mkUser('boss@x.com', { role: 'superadmin' });
const designer = (email = 'des@x.com') => mkUser(email, { jobRole: 'graphic_designer' });
const autoDef = (actor, over = {}) => definitions.create(actor, {
  name: 'Cards completed', description: 'Steady delivery', source: 'auto', metricKey: 'cards_completed', frequency: 'monthly', defaultTarget: 25, jobRole: 'graphic_designer', ...over
}, NOW).then((r) => r.definition);

// make a metric throw for the duration of fn
async function withFailingMetric(metricKey, fn) {
  const original = CATALOGUE[metricKey].compute;
  const log = console.error;
  CATALOGUE[metricKey].compute = async () => { throw new Error('boom'); };
  console.error = () => {};
  try { return await fn(); } finally { CATALOGUE[metricKey].compute = original; console.error = log; }
}

test('a failing metric makes only its own rows unavailable; other KPIs in the same request still resolve', async () => {
  const actor = await boss();
  const d = await designer();
  await autoDef(actor);
  await autoDef(actor, { name: 'Overdue cards', metricKey: 'cards_overdue_open', defaultTarget: 0, direction: 'lower_is_better' });
  await mkCompletion([d], new Date('2026-10-05T10:00:00Z'));

  const { rows } = await withFailingMetric('cards_completed', () => results.listForOwners({ ownerIds: [d._id], frequency: 'monthly', date: NOW, now: NOW, viewer: actor }));
  assert.equal(rows.length, 2);
  const broken = rows.find((r) => r.definition.name === 'Cards completed');
  const fine = rows.find((r) => r.definition.name === 'Overdue cards');
  assert.equal(broken.status, 'unavailable');
  assert.equal(broken.bucket, 'unavailable');
  assert.equal(broken.actual, null);
  assert.equal(broken.progressPct, null);
  assert.equal(broken.expected, null);
  assert.match(broken.explanation, /retried automatically/);
  assert.notEqual(fine.status, 'unavailable');
  assert.equal(fine.actual, 0);
});

test('closeDuePeriods skips an unavailable result, leaves it open, and closes it on the next run', async () => {
  const actor = await boss();
  const d = await designer();
  const def = await autoDef(actor);
  await autoDef(actor, { name: 'Overdue cards', metricKey: 'cards_overdue_open', defaultTarget: 0, direction: 'lower_is_better' });
  await mkCompletion([d], new Date('2026-10-05T10:00:00Z'));

  const first = await withFailingMetric('cards_completed', () => results.closeDuePeriods(NOV));
  assert.equal(first.closed, 1);
  assert.equal(first.skipped, 1);
  const a = await KpiAssignment.findOne({ owner: d._id, definition: def._id });
  const stillOpen = await KpiPeriodResult.findOne({ assignment: a._id, periodStart: OCT.start });
  assert.equal(stillOpen.state, 'open');
  assert.ok(stillOpen.status == null);

  const second = await results.closeDuePeriods(NOV);
  assert.equal(second.skipped, 0);
  const closed = await KpiPeriodResult.findOne({ assignment: a._id, periodStart: OCT.start });
  assert.equal(closed.state, 'closed');
  assert.equal(closed.actual, 1);
});

test('every row carries a bucket and severity', async () => {
  const actor = await boss();
  const d = await designer();
  await autoDef(actor, { defaultTarget: 1 });
  await mkCompletion([d], new Date('2026-10-05T10:00:00Z'));
  const { rows } = await results.listForOwners({ ownerIds: [d._id], frequency: 'monthly', date: NOW, now: NOW, viewer: actor });
  assert.equal(rows[0].bucket, 'good');
  assert.equal(rows[0].severity, null);
});

test('consistency: listForPeriods, listForOwners and assignmentDetail give the same status and actual', async () => {
  const actor = await boss();
  const d = await designer();
  const def = await autoDef(actor);
  await mkCompletion([d], new Date('2026-10-05T10:00:00Z'));
  await mkCompletion([d], new Date('2026-10-09T10:00:00Z'));
  const a = await KpiAssignment.findOne({ owner: d._id, definition: def._id });

  const one = (await results.listForOwners({ ownerIds: [d._id], frequency: 'monthly', date: NOW, now: NOW, viewer: actor })).rows[0];
  const ranged = (await results.listForPeriods({ ownerIds: [d._id], frequency: 'monthly', periodStarts: [OCT.start], viewer: actor, now: NOW })).rows[0];
  const detail = (await results.assignmentDetail(actor, a._id, {}, NOW)).selected;

  for (const r of [ranged, detail]) {
    assert.equal(r.status, one.status);
    assert.equal(r.actual, one.actual);
    assert.equal(r.bucket, one.bucket);
    assert.equal(r.target, one.target);
  }
  assert.equal(one.actual, 2);
});

test('listForPeriods: closed results are frozen, several periods in one read, entries only on request', async () => {
  const actor = await boss();
  const d = await designer();
  const def = await autoDef(actor);
  await mkCompletion([d], new Date('2026-10-05T10:00:00Z'));
  await results.closeDuePeriods(NOV);
  await mkCompletion([d], new Date('2026-10-20T10:00:00Z')); // arrives after the close: must not change October

  const sep = periods.shiftPeriod('monthly', OCT.start, -1);
  const nov = periods.getPeriod('monthly', NOV);
  const { rows, stored } = await results.listForPeriods({ ownerIds: [d._id], frequency: 'monthly', periodStarts: [sep.start, OCT.start, nov.start], viewer: actor, now: NOV });
  const oct = rows.find((r) => r.period.key === OCT.key);
  assert.equal(oct.state, 'closed');
  assert.equal(oct.actual, 1);
  assert.equal(stored.size, 0);                                            // entries not requested
  assert.ok(rows.some((r) => r.period.key === nov.key));                   // the running period was created and is included
  assert.ok(!rows.some((r) => r.period.key === sep.key));                  // nothing existed before the KPI

  const withEntries = await results.listForPeriods({ ownerIds: [d._id], frequency: 'monthly', periodStarts: [OCT.start], viewer: actor, now: NOV, includeEntries: true });
  assert.equal(withEntries.stored.size, 1);
  assert.ok(Array.isArray([...withEntries.stored.values()][0].entries));
  assert.equal(String(def._id), rows[0].definition._id);
});

test('listForPeriods hides the open result of an ended assignment but keeps closed ones', async () => {
  const actor = await boss();
  const d = await designer();
  const def = await autoDef(actor);
  await results.closeDuePeriods(NOV);
  const a = await KpiAssignment.findOne({ owner: d._id, definition: def._id });
  await definitions.archive(actor, def._id);
  const nov = periods.getPeriod('monthly', NOV);
  const { rows } = await results.listForPeriods({ ownerIds: [d._id], frequency: 'monthly', periodStarts: [OCT.start, nov.start], viewer: actor, now: NOV });
  assert.deepEqual(rows.map((r) => r.state), ['closed']);
  assert.ok(a);
});

test('historyStart is the earliest stored period for the frequency, or null', async () => {
  assert.equal(await results.historyStart('monthly'), null);
  const actor = await boss();
  await designer();
  await autoDef(actor);
  assert.equal((await results.historyStart('monthly')).getTime(), OCT.start.getTime());
  assert.equal(await results.historyStart('weekly'), null);
});

test('the new {frequency, periodStart} index exists', async () => {
  await KpiPeriodResult.init();
  const indexes = await KpiPeriodResult.collection.indexes();
  assert.ok(indexes.some((i) => i.key.frequency === 1 && i.key.periodStart === 1));
});

test('a manual KPI keeps its value in ranged reads that leave the entries out (and after the period closes)', async () => {
  const actor = await boss();
  const sia = await mkUser('sia@x.com', { jobRole: 'social_media_manager' });
  const def = (await definitions.create(actor, {
    name: 'Posts published', description: 'Keeps channels active', source: 'manual', unit: 'count', direction: 'higher_is_better',
    accumulates: true, frequency: 'monthly', defaultTarget: 20, jobRole: 'social_media_manager'
  }, NOW)).definition;
  const a = await KpiAssignment.findOne({ owner: sia._id, definition: def._id });
  await results.addEntry(sia, a._id, { value: 7 }, NOW);
  await results.addEntry(sia, a._id, { value: 12 }, NOW);                   // the latest entry wins

  const viaOwners = (await results.listForOwners({ ownerIds: [sia._id], frequency: 'monthly', date: NOW, now: NOW, viewer: actor })).rows[0];
  const viaRange = (await results.listForPeriods({ ownerIds: [sia._id], frequency: 'monthly', periodStarts: [OCT.start], viewer: actor, now: NOW })).rows[0];
  assert.equal(viaOwners.actual, 12);
  assert.equal(viaRange.actual, 12);
  assert.equal(viaRange.status, viaOwners.status);

  await results.closeDuePeriods(NOV);
  const closed = (await results.listForPeriods({ ownerIds: [sia._id], frequency: 'monthly', periodStarts: [OCT.start], viewer: actor, now: NOV })).rows[0];
  assert.equal(closed.state, 'closed');
  assert.equal(closed.actual, 12);
});

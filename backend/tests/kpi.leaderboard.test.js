// The monthly KPI leaderboard against an in-memory MongoDB: which periods count, live / provisional / final, who sees
// what, freezing a month (idempotent, unaffected by later edits) and the HTTP route. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const periods = require('../services/kpi/periods');
const leaderboard = require('../services/kpi/leaderboard');
const KpiMonthlyStanding = require('../models/KpiMonthlyStanding');

const { mongoose, mkUser, clearAll, models } = fx;
const { KpiAssignment, KpiPeriodResult } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init(), KpiMonthlyStanding.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => { await clearAll(); await KpiMonthlyStanding.deleteMany({}); });

const NOW = new Date('2026-10-15T06:30:00Z');        // 15 Oct 2026, noon IST
const AFTER = new Date('2026-11-03T06:30:00Z');      // 3 Nov: October is over but not frozen yet (late entries still allowed)
const FROZEN = new Date('2026-11-08T20:30:00Z');     // 9 Nov 02:00 IST: updates for October are closed
const OCT = periods.getPeriod('monthly', NOW);

const boss = () => mkUser('boss@x.com', { role: 'superadmin' });
const poster = (email, over = {}) => mkUser(email, { jobRole: 'social_media_manager', ...over });
const kpi = (actor, name, over = {}) => definitions.create(actor, {
  name, description: 'Why it matters', source: 'manual', unit: 'count', direction: 'higher_is_better',
  accumulates: false, frequency: 'monthly', defaultTarget: 100, jobRole: 'social_media_manager', ...over
}, NOW).then((r) => r.definition);
// A value for October (the period is named, so late and corrective entries land in October too)
const enter = async (user, def, value, at = NOW, actor = user) => {
  const a = await KpiAssignment.findOne({ owner: user._id, definition: def._id });
  return results.addEntry(actor, a._id, { value, periodStart: OCT.start.toISOString() }, at);
};

test('periodStartsFor: weeks count in the month they end in (each once, all finished by month end), the quarter only in its last month, nothing not yet started', () => {
  const after = new Date('2027-01-10T00:00:00Z');
  const oct = leaderboard.periodStartsFor(OCT, after);
  // 1 Oct 2026 is a Thursday: the week of 28 Sep ends in October; the week of 26 Oct ends on 1 Nov, so it is November's
  assert.deepEqual(oct.weekly.map((d) => periods.formatIstDay(d)), ['28 Sep', '5 Oct', '12 Oct', '19 Oct']);
  const nov = leaderboard.periodStartsFor(periods.getPeriod('monthly', new Date('2026-11-15T00:00:00Z')), after);
  assert.deepEqual(nov.weekly.map((d) => periods.formatIstDay(d)), ['26 Oct', '2 Nov', '9 Nov', '16 Nov', '23 Nov']);
  for (const s of oct.weekly) assert.ok(periods.getPeriod('weekly', s).end <= OCT.end, 'every counted week is over when the month is');
  assert.deepEqual(oct.quarterly, []);
  assert.equal(oct.monthly.length, 1);
  const dec = leaderboard.periodStartsFor(periods.getPeriod('monthly', new Date('2026-12-10T00:00:00Z')), after);
  assert.equal(dec.quarterly.length, 1, 'Q3 (Oct-Dec) counts in December');
  const live = leaderboard.periodStartsFor(OCT, NOW);
  assert.deepEqual(live.weekly.map((d) => periods.formatIstDay(d)), ['28 Sep', '5 Oct', '12 Oct'], 'future weeks are not counted');
});

test('every resolved KPI row carries its points; an update recalculates them instead of adding', async () => {
  const actor = await boss();
  const p = await poster('p@x.com');
  const def = await kpi(actor, 'Posts');
  let saved = await enter(p, def, 80);
  assert.equal(saved.points, 80);
  saved = await enter(p, def, 80);
  assert.equal(saved.points, 80, 'the same value again earns nothing extra');
  saved = await enter(p, def, 50);
  assert.equal(saved.points, 50);
  const { rows } = await results.listForOwners({ ownerIds: [p._id], frequency: 'monthly', date: NOW, now: NOW, viewer: p });
  assert.equal(rows[0].points, 50);
});

test('ranking and visibility: employees see the top 10 and themselves; kpis.view_all sees everyone with breakdowns', async () => {
  const actor = await boss();
  const people = [];
  for (let i = 0; i < 12; i++) people.push(await poster(`p${i}@x.com`, { firstName: `P${String(i).padStart(2, '0')}` }));
  const solo = await poster('solo@x.com', { firstName: 'Solo' });
  const viewAll = await mkUser('viewer@x.com', { permissions: ['kpis.view_all'] });
  const [k1, k2] = [await kpi(actor, 'Posts'), await kpi(actor, 'Replies')];
  for (let i = 0; i < 12; i++) {
    await enter(people[i], k1, 100 - i * 5);
    await enter(people[i], k2, 100 - i * 5);
  }
  await enter(solo, k1, 120); // the other KPI is never entered: one scored KPI is not enough to be ranked

  const last = people[11];
  const mine = await leaderboard.getLeaderboard(last, null, NOW);
  assert.equal(mine.state, 'live');
  assert.equal(mine.month.key, '2026-10');
  assert.equal(mine.totalRanked, 12);
  assert.equal(mine.rows.length, 10);
  assert.deepEqual(mine.rows.map((r) => r.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(mine.rows[0].score, 100);
  assert.equal(mine.rows[0].kpis, undefined, 'no KPI breakdown of other people');
  assert.equal(mine.me.rank, 12);
  assert.equal(mine.me.score, 45);
  assert.equal(mine.me.kpis.length, 2, 'your own breakdown');
  assert.deepEqual(mine.unranked, [], 'the unranked list is for managers');
  assert.equal(mine.canViewAll, false);

  const soloView = await leaderboard.getLeaderboard(solo, null, NOW);
  assert.equal(soloView.me.rank, null);
  assert.match(soloView.me.reason, /at least 2 scored KPIs/);

  const full = await leaderboard.getLeaderboard(viewAll, null, NOW);
  assert.equal(full.rows.length, 12);
  assert.ok(full.rows.every((r) => Array.isArray(r.kpis)));
  assert.deepEqual(full.unranked.map((r) => r.firstName), ['Solo']);
  assert.equal(full.me, null, 'the viewer has no KPIs');
  const byBoss = await leaderboard.getLeaderboard(actor, null, NOW);
  assert.equal(byBoss.rows.length, 12, 'superadmin sees everyone');
});

test('a finished month is provisional until it is frozen, then final: frozen once, idempotent, unaffected by later edits', async () => {
  const actor = await boss();
  const a = await poster('a@x.com', { firstName: 'Ann' });
  const b = await poster('b@x.com', { firstName: 'Ben' });
  const [k1, k2] = [await kpi(actor, 'Posts'), await kpi(actor, 'Replies')];
  await enter(a, k1, 90); await enter(a, k2, 90);
  await enter(b, k1, 60);
  await enter(b, k2, 70, AFTER); // a late entry inside the 7-day window still counts

  const prov = await leaderboard.getLeaderboard(actor, '2026-10', AFTER);
  assert.equal(prov.state, 'provisional');
  assert.equal(new Date(prov.finalFrom).toISOString(), OCT.end.toISOString(), 'frozen from the 1st');
  assert.deepEqual(prov.rows.map((r) => [r.firstName, r.score]), [['Ann', 90], ['Ben', 65]]);

  await assert.rejects(leaderboard.freezeMonth(OCT, NOW), /before it has ended/);
  const first = await leaderboard.freezeMonth(OCT, FROZEN);
  assert.equal(first.created, true);
  const again = await leaderboard.freezeMonth(OCT, FROZEN);
  assert.equal(again.created, false);
  assert.equal(await KpiMonthlyStanding.countDocuments(), 1);

  await enter(b, k1, 100, new Date('2026-11-20T06:30:00Z'), actor); // a manager corrects history later
  const fin = await leaderboard.getLeaderboard(b, '2026-10', new Date('2026-11-21T06:30:00Z'));
  assert.equal(fin.state, 'final');
  assert.ok(fin.frozenAt);
  assert.equal(fin.me.score, 65, 'the frozen standing does not move');
  assert.equal(fin.me.rank, 2);
});

test('month validation: a bad key or a month that has not started is refused', async () => {
  const actor = await boss();
  await assert.rejects(leaderboard.getLeaderboard(actor, '2026-13', NOW), /valid month/);
  await assert.rejects(leaderboard.getLeaderboard(actor, '2026-12', NOW), /hasn't started/);
});

test('HTTP: signed in only, the month is validated', async () => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/kpis', require('../routes/kpis'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api/kpis`;
  try {
    const plain = await mkUser('plain@x.com', { permissions: [] });
    const token = jwt.sign({ id: plain._id }, process.env.JWT_SECRET);
    const get = (url, t) => fetch(base + url, { headers: t ? { authorization: `Bearer ${t}` } : {} });
    assert.equal((await get('/leaderboard')).status, 401);
    assert.equal((await get('/leaderboard?month=2026-1', token)).status, 400);
    assert.equal((await get('/leaderboard?month=nope', token)).status, 400);
    const ok = await get('/leaderboard', token);
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.data.state, 'live');
    assert.deepEqual(body.data.rows, []);
  } finally { srv.close(); }
});

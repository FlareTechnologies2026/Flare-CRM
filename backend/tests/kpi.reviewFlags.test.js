// Raise / promotion review flags (services/kpi/reviewFlags.js): the streak rules, raising each flag once per streak,
// decisions (never about yourself, never twice) and the kpis.review routes. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');
const periods = require('../services/kpi/periods');
const reviewFlags = require('../services/kpi/reviewFlags');
const KpiMonthlyStanding = require('../models/KpiMonthlyStanding');
const PerformanceReviewFlag = require('../models/PerformanceReviewFlag');
const { PERMISSIONS } = require('../utils/permissions');

const { mongoose, mkUser, clearAll, models } = fx;
const { AuditLog } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiMonthlyStanding.init(), PerformanceReviewFlag.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => { await clearAll(); await KpiMonthlyStanding.deleteMany({}); await PerformanceReviewFlag.deleteMany({}); });

const month = (k) => { const [y, m] = k.split('-').map(Number); return periods.getPeriod('monthly', new Date(Date.UTC(y, m - 1, 15))); };
// rows: [[userId, rank|null, score]]
const standing = (monthKey, rows) => ({
  monthKey, rows: rows.map(([user, rank, score]) => ({ user: String(user), rank, score, eligible: rank != null, firstName: 'U', lastName: String(user) }))
});
const save = (s) => {
  const p = month(s.monthKey);
  return KpiMonthlyStanding.create({ ...s, periodStart: p.start, periodEnd: p.end, frozenAt: p.end, minScoredKpis: 2, pointsCap: 120 });
};
const MONTHS = ['2026-10', '2026-09', '2026-08', '2026-07', '2026-06', '2026-05']; // newest first

test('the permission exists and is grantable', () => {
  assert.ok(PERMISSIONS.includes('kpis.review'));
});

test('findStreaks: top 3 for 3 months -> raise; 100+ for 6 months -> promotion; a gap in the streak breaks it', () => {
  const s = MONTHS.map((k, i) => standing(k, [
    ['ann', 1, 104],                         // both rules, every month
    ['ben', i < 3 ? [3, 2, 3][i] : 6, 95],   // top 3 only for the last 3 months
    ['cat', i === 1 ? 4 : 2, 101],           // fell to #4 in September: no raise review; 100+ all along: promotion
    ['dan', i === 2 ? null : 1, 110]         // not ranked in August: neither
  ]));
  const got = reviewFlags.findStreaks(s).map((c) => `${c.user}:${c.type}`).sort();
  assert.deepEqual(got, ['ann:promotion', 'ann:raise', 'ben:raise', 'cat:promotion']);

  const ben = reviewFlags.findStreaks(s).find((c) => c.user === 'ben');
  assert.deepEqual(ben.evidence.map((e) => [e.monthKey, e.rank]), [['2026-08', 3], ['2026-09', 2], ['2026-10', 3]], 'oldest first');
  assert.equal(ben.evidence[0].label, 'August 2026');
  assert.equal(ben.evidence[0].totalRanked, 3);
  assert.deepEqual(reviewFlags.findStreaks(s.slice(0, 2)), [], 'two months are not a streak');
  assert.deepEqual(reviewFlags.findStreaks([]), []);
});

test('evaluateMonth raises each flag once, needs consecutive frozen months, and re-flags only after a fresh full streak', async () => {
  const ann = await mkUser('ann@x.com');
  const ben = await mkUser('ben@x.com');
  for (const k of MONTHS) await save(standing(k, [[ann._id, 1, 104], [ben._id, 2, 90]]));

  assert.deepEqual(await reviewFlags.evaluateMonth('2026-10'), { created: 3 }); // ann raise + promotion, ben raise
  assert.deepEqual(await reviewFlags.evaluateMonth('2026-10'), { created: 0 }, 'idempotent');
  assert.deepEqual(await reviewFlags.evaluateMonth('2026-12'), { created: 0 }, 'a month that is not frozen does nothing');

  // November continues the streak: still pending, so nothing new
  await save(standing('2026-11', [[ann._id, 1, 104], [ben._id, 2, 90]]));
  assert.deepEqual(await reviewFlags.evaluateMonth('2026-11'), { created: 0 });

  // decided: the same window never produces another flag; a fresh 3-month streak does
  await PerformanceReviewFlag.updateMany({ type: 'raise' }, { $set: { status: 'declined' } });
  await save(standing('2026-12', [[ann._id, 1, 104], [ben._id, 2, 90]]));
  assert.deepEqual(await reviewFlags.evaluateMonth('2026-12'), { created: 0 }, 'Oct-Dec overlaps the flagged window');
  await save(standing('2027-01', [[ann._id, 1, 104], [ben._id, 2, 90]]));
  assert.deepEqual(await reviewFlags.evaluateMonth('2027-01'), { created: 2 }, 'Nov-Jan is a fresh streak: both raise reviews again');

  // a missing month breaks the run of consecutive standings
  await PerformanceReviewFlag.deleteMany({});
  await KpiMonthlyStanding.deleteOne({ monthKey: '2026-09' });
  const run = await reviewFlags.consecutiveStandings('2026-10');
  assert.deepEqual(run.map((s) => s.monthKey), ['2026-10']);
  assert.deepEqual(await reviewFlags.evaluateMonth('2026-10'), { created: 0 });
});

test('decide: never about yourself, audit-logged, cannot be decided twice; deferred stays pending', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const ann = await mkUser('ann@x.com');
  const reviewer = await mkUser('rev@x.com', { permissions: ['kpis.review'] });
  for (const k of MONTHS.slice(0, 3)) await save(standing(k, [[ann._id, 1, 99], [reviewer._id, 2, 98]]));
  await reviewFlags.evaluateMonth('2026-10');
  const annFlag = await PerformanceReviewFlag.findOne({ user: ann._id });
  const ownFlag = await PerformanceReviewFlag.findOne({ user: reviewer._id });

  await assert.rejects(reviewFlags.decide(reviewer, ownFlag._id, { decision: 'approved' }), /about yourself/);
  await assert.rejects(reviewFlags.decide(reviewer, annFlag._id, { decision: 'maybe' }), /approved, declined or deferred/);

  const deferred = await reviewFlags.decide(reviewer, annFlag._id, { decision: 'deferred', note: 'After the appraisal cycle' });
  assert.equal(deferred.status, 'deferred');
  assert.equal(deferred.decidedBy, null);
  assert.equal((await reviewFlags.list()).length, 2, 'deferred is still pending');

  const done = await reviewFlags.decide(boss, annFlag._id, { decision: 'approved', note: 'Well deserved' });
  assert.equal(done.status, 'approved');
  assert.equal(done.decidedBy.firstName, 'Una');
  assert.equal(done.note, 'Well deserved');
  assert.deepEqual(done.evidence.map((e) => e.rank), [1, 1, 1]);
  await assert.rejects(reviewFlags.decide(reviewer, annFlag._id, { decision: 'declined' }), /already been decided/);

  const stored = await PerformanceReviewFlag.findById(annFlag._id).lean();
  assert.deepEqual(stored.history.map((h) => h.status), ['open', 'deferred', 'approved']);
  assert.equal(await AuditLog.countDocuments({ entity: 'kpi', action: 'status_change', entityId: annFlag._id }), 2);
  assert.deepEqual((await reviewFlags.list({ status: 'decided' })).map((f) => f.id), [String(annFlag._id)]);
  assert.equal((await reviewFlags.list({ status: 'all' })).length, 2);
});

test('HTTP: kpis.review only (Super Admin always), validated input', async () => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/kpis', require('../routes/kpis'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api/kpis`;
  try {
    const boss = await mkUser('boss@x.com', { role: 'superadmin' });
    const manager = await mkUser('mgr@x.com', { role: 'admin', permissions: ['kpis.manage', 'kpis.view_all'] });
    const reviewer = await mkUser('rev@x.com', { permissions: ['kpis.review'] });
    const ann = await mkUser('ann@x.com');
    for (const k of MONTHS.slice(0, 3)) await save(standing(k, [[ann._id, 1, 99]]));
    await reviewFlags.evaluateMonth('2026-10');
    const flag = await PerformanceReviewFlag.findOne({ user: ann._id });

    const t = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
    const call = (method, url, u, body) => fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(u ? { authorization: `Bearer ${t(u)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });

    assert.equal((await call('GET', '/review-flags')).status, 401);
    assert.equal((await call('GET', '/review-flags', ann)).status, 403);
    assert.equal((await call('GET', '/review-flags', manager)).status, 403, 'managing KPIs is not deciding pay');
    assert.equal((await call('GET', '/review-flags?status=weird', reviewer)).status, 400);
    const listed = await call('GET', '/review-flags', reviewer);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).data.length, 1);
    assert.equal((await call('GET', '/review-flags?status=all', boss)).status, 200);

    assert.equal((await call('PUT', `/review-flags/${flag._id}`, manager, { decision: 'approved' })).status, 403);
    assert.equal((await call('PUT', `/review-flags/${flag._id}`, reviewer, { decision: 'yes' })).status, 400);
    assert.equal((await call('PUT', `/review-flags/${flag._id}`, reviewer, {})).status, 400);
    assert.equal((await call('PUT', `/review-flags/${flag._id}`, reviewer, { decision: 'approved', note: 'x'.repeat(501) })).status, 400);
    assert.equal((await call('PUT', '/review-flags/not-an-id', reviewer, { decision: 'approved' })).status, 404);
    const ok = await call('PUT', `/review-flags/${flag._id}`, reviewer, { decision: 'approved', status: 'hacked', decidedBy: String(ann._id) });
    assert.equal(ok.status, 200, 'unknown fields are stripped');
    const body = await ok.json();
    assert.equal(body.data.status, 'approved');
    assert.equal(body.data.decidedBy._id, String(reviewer._id));
    assert.equal((await call('PUT', `/review-flags/${flag._id}`, boss, { decision: 'declined' })).status, 409);
  } finally { srv.close(); }
});

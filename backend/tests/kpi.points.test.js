// Leaderboard points, monthly scores and ranks (services/kpi/points.js). Pure: no database. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { POINTS_CAP, MIN_SCORED_KPIS, pointsFor, personScore, rank } = require('../services/kpi/points');

const row = (over = {}) => ({
  assignmentId: 'a1', status: 'achieved', actual: 20, target: 20, expected: null, state: 'closed',
  period: { key: '2026-10' },
  definition: { _id: 'd1', name: 'Posts', unit: 'count', direction: 'higher_is_better', frequency: 'monthly' },
  ...over,
  ...(over.definition ? { definition: { _id: 'd1', name: 'Posts', unit: 'count', direction: 'higher_is_better', frequency: 'monthly', ...over.definition } } : {})
});
const lower = { direction: 'lower_is_better' };

test('points are the achievement against target, capped', () => {
  assert.equal(pointsFor(row({ actual: 16, status: 'missed' })), 80);
  assert.equal(pointsFor(row({ actual: 20 })), 100);
  assert.equal(pointsFor(row({ actual: 30 })), POINTS_CAP);
  assert.equal(pointsFor(row({ actual: 1000 })), POINTS_CAP);
  assert.equal(pointsFor(row({ actual: -5, status: 'missed' })), 0, 'never negative');
  assert.equal(pointsFor(row({ actual: 13.333, target: 20, status: 'missed' })), 67, 'rounded to whole points');
});

test('lower-is-better KPIs are inverted; a zero result on a positive limit earns the cap', () => {
  assert.equal(pointsFor(row({ definition: lower, target: 10, actual: 10 })), 100);
  assert.equal(pointsFor(row({ definition: lower, target: 10, actual: 20, status: 'missed' })), 50);
  assert.equal(pointsFor(row({ definition: lower, target: 10, actual: 9 })), 111);
  assert.equal(pointsFor(row({ definition: lower, target: 10, actual: 8 })), POINTS_CAP, '125 is capped');
  assert.equal(pointsFor(row({ definition: lower, target: 10, actual: 0 })), POINTS_CAP);
});

test('a target of zero is met or not, with no gradient', () => {
  assert.equal(pointsFor(row({ target: 0, actual: 0 })), 100);
  assert.equal(pointsFor(row({ target: 0, actual: 3 })), 100);
  assert.equal(pointsFor(row({ definition: lower, target: 0, actual: 0 })), 100);
  assert.equal(pointsFor(row({ definition: lower, target: 0, actual: 1, status: 'missed' })), 0);
});

test('an open accumulating KPI is judged against the pace to date, like its status', () => {
  // 9 done of a monthly 20, half the month gone: expected 10, so 90 points (not 45)
  assert.equal(pointsFor(row({ state: 'open', status: 'at_risk', actual: 9, target: 20, expected: 10 })), 90);
  // already past the full target early in the month: capped, not astronomically high
  assert.equal(pointsFor(row({ state: 'open', status: 'achieved', actual: 20, target: 20, expected: 4 })), POINTS_CAP);
});

test('results that cannot be judged earn nothing yet (null); a never-reported manual KPI earns 0', () => {
  for (const status of ['too_early', 'tracking', 'no_data', 'unavailable']) assert.equal(pointsFor(row({ status })), null, status);
  assert.equal(pointsFor(row({ status: 'on_track', target: null })), null, 'no target = tracking only');
  assert.equal(pointsFor(row({ status: 'not_reported', actual: null })), 0);
  assert.equal(pointsFor(null), null);
});

test('personScore: each KPI averages its scored periods; the score averages the scored KPIs', () => {
  const rows = [
    row({ assignmentId: 'w', definition: { _id: 'dw', name: 'Weekly calls', frequency: 'weekly' }, period: { key: '2026-W41' }, points: 100 }),
    row({ assignmentId: 'w', definition: { _id: 'dw', name: 'Weekly calls', frequency: 'weekly' }, period: { key: '2026-W42' }, points: 50 }),
    row({ assignmentId: 'w', definition: { _id: 'dw', name: 'Weekly calls', frequency: 'weekly' }, period: { key: '2026-W43' }, points: null, status: 'too_early' }),
    row({ assignmentId: 'm', definition: { _id: 'dm', name: 'Monthly posts' }, points: 90 }),
    row({ assignmentId: 'n', definition: { _id: 'dn', name: 'New KPI' }, points: null, status: 'no_data' })
  ];
  const s = personScore(rows);
  assert.equal(s.kpisTotal, 3);
  assert.equal(s.kpisScored, 2);
  assert.equal(s.score, 82.5); // (75 + 90) / 2
  const weekly = s.kpis.find((k) => k.assignment === 'w');
  assert.deepEqual([weekly.points, weekly.periodsScored, weekly.periods, weekly.status], [75, 2, 3, 'too_early']);
  assert.equal(s.kpis.find((k) => k.assignment === 'n').points, null);
  assert.equal(personScore([]).score, null);
});

test('rank: highest score first, ties share a rank, too few scored KPIs means not ranked (with a reason)', () => {
  const p = (n, score, kpisScored = 3) => ({ user: n, firstName: n, lastName: '', score, kpisScored, kpisTotal: 3 });
  const out = rank([p('Cara', 90), p('Abe', 95), p('Bea', 90), p('Dan', 70), p('Eve', 100, 1), p('Fay', null, 0)]);
  assert.deepEqual(out.map((x) => [x.user, x.rank]), [['Abe', 1], ['Bea', 2], ['Cara', 2], ['Dan', 4], ['Eve', null], ['Fay', null]]);
  assert.ok(out.slice(0, 4).every((x) => x.eligible && x.reason === null));
  assert.match(out[4].reason, new RegExp(`at least ${MIN_SCORED_KPIS} scored KPIs`));
  assert.match(out[5].reason, /No KPI could be scored/);
  assert.equal(rank([p('Solo', 80, 2)], { minScored: 3 })[0].rank, null, 'the minimum is configurable');
});

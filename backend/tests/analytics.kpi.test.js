// Pure analytics logic: buckets, summaries, per-KPI aggregates, comparisons, completeness and the trend grid.
// No database. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bucketOf, severityOf } = require('../services/kpi/buckets');
const a = require('../services/analytics/kpi');

// a minimal resolve()-shaped row
let n = 0;
const row = (over = {}) => {
  const { definition = {}, ...rest } = over;
  n += 1;
  const status = rest.status || 'achieved';
  const source = (definition.source) || 'auto';
  return {
    id: `r${n}`, assignmentId: `a${n}`, owner: { _id: `u${n}`, firstName: 'U', lastName: String(n) },
    definition: { _id: 'd1', name: 'KPI', unit: 'count', accumulates: true, teamOutcome: false, metricKey: 'cards_completed', source, frequency: 'monthly', ...definition },
    state: 'closed', target: 10, actual: 10, detail: null, status, bucket: bucketOf(status, source), severity: severityOf(status), stale: false,
    period: { start: new Date('2026-10-01T00:00:00Z') }, ...rest
  };
};

test('bucketOf covers every status for both sources', () => {
  const cases = [
    ['achieved', 'auto', 'good'], ['on_track', 'manual', 'good'],
    ['at_risk', 'auto', 'below'], ['partial', 'manual', 'below'], ['off_track', 'auto', 'below'], ['missed', 'manual', 'below'],
    ['no_data', 'manual', 'awaiting'], ['not_reported', 'manual', 'awaiting'],
    ['no_data', 'auto', 'not_evaluable'], ['too_early', 'auto', 'not_evaluable'], ['tracking', 'manual', 'not_evaluable'],
    ['unavailable', 'auto', 'unavailable']
  ];
  for (const [status, source, bucket] of cases) assert.equal(bucketOf(status, source), bucket, `${status}/${source}`);
  assert.equal(severityOf('at_risk'), 'band');
  assert.equal(severityOf('partial'), 'band');
  assert.equal(severityOf('off_track'), 'bad');
  assert.equal(severityOf('missed'), 'bad');
  assert.equal(severityOf('achieved'), null);
});

test('summarise: missing data stays out of the on-target denominator; pct is null when nothing can be judged', () => {
  const s = a.summarise([
    row({ status: 'achieved' }), row({ status: 'on_track' }), row({ status: 'off_track' }), row({ status: 'at_risk' }),
    row({ status: 'no_data', definition: { source: 'manual' } }), row({ status: 'too_early' }), row({ status: 'unavailable' })
  ]);
  assert.equal(s.total, 7);
  assert.deepEqual([s.good, s.below, s.band, s.bad, s.awaiting, s.notEvaluable, s.unavailable], [2, 2, 1, 1, 1, 1, 1]);
  assert.deepEqual(s.onTarget, { n: 2, of: 4, pct: 50 });
  assert.equal(a.summarise([row({ status: 'too_early' })]).onTarget.pct, null);
  assert.equal(a.summarise([]).onTarget.of, 0);
});

test('aggregateByDefinition: sum with targets, a missing target, and nulls excluded and counted', () => {
  const rows = [row({ actual: 4, target: 5 }), row({ actual: 6, target: 5 })];
  const [g] = a.aggregateByDefinition(rows);
  assert.equal(g.method, 'sum');
  assert.equal(g.value, 10);
  assert.equal(g.targetTotal, 10);

  const [noT] = a.aggregateByDefinition([row({ actual: 4, target: 5 }), row({ actual: 6, target: null })]);
  assert.equal(noT.value, 10);
  assert.equal(noT.targetTotal, null);

  const [nul] = a.aggregateByDefinition([row({ actual: 4 }), row({ actual: null, status: 'no_data' })]);
  assert.equal(nul.value, 4);
  assert.deepEqual(nul.excluded, { n: 1, reason: 'no value' });
  assert.equal(nul.included, 1);
});

test('aggregateByDefinition: on-time rate is pooled from the cards, not averaged (1/1 and 30/40 = 31/41 = 75.6%)', () => {
  const def = { unit: 'percent', accumulates: false, metricKey: 'cards_on_time_rate' };
  const [g] = a.aggregateByDefinition([
    row({ definition: def, actual: 100, detail: { onTime: 1, withDeadline: 1 } }),
    row({ definition: def, actual: 75, detail: { onTime: 30, withDeadline: 40 } })
  ]);
  assert.equal(g.method, 'pooled_rate');
  assert.equal(g.value, 75.6);
  assert.equal(g.numerator, 31);
  assert.equal(g.denominator, 41);
  assert.equal(g.targetTotal, null);
  const [empty] = a.aggregateByDefinition([row({ definition: def, actual: null, detail: { onTime: 0, withDeadline: 0 } })]);
  assert.equal(empty.value, null);
});

test('aggregateByDefinition: a team outcome is shown once, never summed; non-accumulating and percent KPIs have no combined value', () => {
  const team = { teamOutcome: true, metricKey: 'leads_created' };
  const [t] = a.aggregateByDefinition([row({ definition: team, actual: 74, target: 70 }), row({ definition: team, actual: 74, target: 70 })]);
  assert.equal(t.method, 'team_outcome');
  assert.equal(t.value, 74);
  assert.equal(t.targetTotal, 70);

  const [differing] = a.aggregateByDefinition(
    [row({ definition: team, actual: 74 }), row({ definition: team, actual: 80 })], { warn: () => {} }
  );
  assert.equal(differing.value, 74);

  const [manualAvg] = a.aggregateByDefinition([row({ definition: { source: 'manual', accumulates: false, unit: 'number', metricKey: null }, actual: 3 })]);
  assert.equal(manualAvg.method, 'none');
  assert.equal(manualAvg.value, null);
  const [pctUnit] = a.aggregateByDefinition([row({ definition: { unit: 'percent', accumulates: true, metricKey: 'pm_projects_avg_health' }, actual: 80 })]);
  assert.equal(pctUnit.method, 'none');
});

test('compare: improved / declined / same / na, deltas by unit, target change, missing previous', () => {
  const cur = (over) => row({ assignmentId: 'x', ...over });
  const prev = (over) => row({ assignmentId: 'x', ...over });

  assert.equal(a.compare([cur({ status: 'achieved' })], [prev({ status: 'off_track' })]).items[0].statusChange, 'improved');
  assert.equal(a.compare([cur({ status: 'missed' })], [prev({ status: 'partial' })]).items[0].statusChange, 'declined');
  assert.equal(a.compare([cur({ status: 'partial' })], [prev({ status: 'at_risk' })]).items[0].statusChange, 'same');
  assert.equal(a.compare([cur({ status: 'no_data', definition: { source: 'manual' } })], [prev({ status: 'achieved' })]).items[0].statusChange, 'na');

  const c = a.compare([cur({ actual: 15 })], [prev({ actual: 10 })]).items[0];
  assert.equal(c.deltaAbs, 5);
  assert.equal(c.deltaPct, 50);
  assert.equal(c.deltaPp, null);

  const zero = a.compare([cur({ actual: 5 })], [prev({ actual: 0 })]).items[0];
  assert.equal(zero.deltaAbs, 5);
  assert.equal(zero.deltaPct, null);                                      // never a % change from zero

  const pctDef = { unit: 'percent', accumulates: false };
  const pp = a.compare([cur({ definition: pctDef, actual: 92 })], [prev({ definition: pctDef, actual: 88 })]).items[0];
  assert.equal(pp.deltaPp, 4);
  assert.equal(pp.deltaPct, null);

  const moved = a.compare([cur({ target: 30 })], [prev({ target: 25 })]).items[0];
  assert.equal(moved.targetChanged, true);
  assert.equal(a.compare([cur({ target: 25 })], [prev({ target: 25 })]).items[0].targetChanged, false);

  const none = a.compare([cur({})], []);
  assert.equal(none.items[0].prev, null);
  assert.equal(none.items[0].statusChange, 'na');
  assert.deepEqual(none.totals, { improved: 0, declined: 0, same: 0, na: 1 });
});

test('compare: an unfinished (live) total is not compared by value with a finished one, but status still is', () => {
  const live = row({ assignmentId: 'x', state: 'open', actual: 9, status: 'off_track' });
  const final = row({ assignmentId: 'x', state: 'closed', actual: 21, status: 'achieved' });
  const c = a.compare([live], [final]).items[0];
  assert.equal(c.liveVsFinal, true);
  assert.equal(c.deltaAbs, null);
  assert.equal(c.deltaPct, null);
  assert.equal(c.statusChange, 'declined');
  // a non-accumulating KPI keeps its value delta
  const pct = { unit: 'percent', accumulates: false };
  const c2 = a.compare([row({ assignmentId: 'y', definition: pct, state: 'open', actual: 80 })], [row({ assignmentId: 'y', definition: pct, state: 'closed', actual: 70 })]).items[0];
  assert.equal(c2.deltaPp, 10);
});

test('completeness: on time / late / not reported / pending, at the exact period boundary', () => {
  const end = new Date('2026-11-01T00:00:00Z');
  const defs = new Map([['d1', { source: 'manual' }], ['d2', { source: 'auto' }]]);
  const mk = (over) => ({ _id: `s${++n}`, definition: 'd1', owner: 'u1', periodStart: new Date('2026-10-01T00:00:00Z'), periodEnd: end, state: 'closed', entries: [], ...over });
  const stored = [
    mk({ entries: [{ enteredAt: new Date(end.getTime() - 1) }] }),               // 1 ms before the end: on time
    mk({ entries: [{ enteredAt: new Date(end.getTime()) }] }),                    // exactly at the end: late
    mk({ entries: [] }),                                                          // closed, nothing entered
    mk({ state: 'open', entries: [] }),                                           // still open
    mk({ definition: 'd2', entries: [] })                                         // automatic: ignored
  ];
  assert.equal(a.classify(stored[0]), 'onTime');
  assert.equal(a.classify(stored[1]), 'late');
  assert.equal(a.classify(stored[2]), 'notReported');
  assert.equal(a.classify(stored[3]), 'pending');

  const { cells, overall } = a.completeness(stored, defs, new Set([stored[3]._id]));
  assert.equal(cells.length, 1);
  assert.deepEqual([cells[0].onTime, cells[0].late, cells[0].notReported, cells[0].pending, cells[0].stale], [1, 1, 1, 1, 1]);
  assert.deepEqual(overall, { onTime: 1, late: 1, notReported: 1, pending: 1, of: 3, pct: 33.3 });
});

test('trendGrid: results, not-assigned and before-history cells', () => {
  const p = (d, k) => ({ start: new Date(d), key: k, label: k });
  const periods = [p('2026-08-01T00:00:00Z', 'Aug'), p('2026-09-01T00:00:00Z', 'Sep'), p('2026-10-01T00:00:00Z', 'Oct')];
  const octRow = row({ owner: { _id: 'u1', firstName: 'A', lastName: 'B' }, status: 'off_track' });
  const byStart = new Map([[periods[2].start.getTime(), [octRow]]]);
  const grid = a.trendGrid({ periods, rowsByPeriodStart: byStart, axis: 'owner', historyStart: new Date('2026-09-01T00:00:00Z'), axisItems: [{ id: 'u1', label: 'A B' }] });
  assert.deepEqual(grid.rows[0].cells.map((c) => c.kind), ['before_history', 'not_assigned', 'result']);
  assert.equal(grid.rows[0].cells[2].status, 'off_track');
  assert.equal(grid.rows[0].cells[2].periodKey, 'Oct');
});

// Leaderboard points. Pure: everything comes in as arguments (resolved KPI rows from results.resolve), nothing is read
// from the database or the clock. This is the only place points, monthly scores and ranks are decided.
//
// A KPI result earns its achievement against target, in points: 80% of target = 80 points, capped at POINTS_CAP.
// - Lower-is-better KPIs are inverted (half the limit = 2x as good, still capped).
// - While an accumulating KPI's period is open it is judged against the pace to date (`expected`), exactly like its
//   status, so a monthly target is not "20% achieved" on the 6th.
// - A manual update replaces the KPI's value for the period; it never adds points. Updating more often earns nothing.
// - Results that can't be judged (too early, tracking only, no data, unavailable) earn no points yet: null, not 0.
// - A manual KPI that was never reported once its period ended scores 0, so skipping updates never helps.
const POINTS_CAP = 120;          // the most one KPI can earn (120% of target)
const MIN_SCORED_KPIS = 2;       // a person needs this many scored KPIs in a month to be ranked
const TOP_N = 10;                // employees see the top N plus their own row

const UNSCORED = new Set(['too_early', 'tracking', 'no_data', 'unavailable']);

const round1 = (n) => Math.round(n * 10) / 10;

function pointsFor(row) {
  if (!row || !row.definition) return null;
  const { status, actual, target, expected, definition } = row;
  if (status === 'not_reported') return 0;
  if (UNSCORED.has(status)) return null;
  if (target == null || actual == null || !Number.isFinite(actual) || !Number.isFinite(target)) return null;

  const higher = definition.direction !== 'lower_is_better';
  const goal = expected != null && Number.isFinite(expected) ? expected : target;
  let ratio;
  if (higher) ratio = goal > 0 ? actual / goal : (actual >= goal ? 1 : 0);
  else if (goal > 0) ratio = actual <= 0 ? POINTS_CAP / 100 : goal / actual;
  else ratio = actual <= goal ? 1 : 0; // a limit of zero (or below): met or not, no gradient
  return Math.max(0, Math.min(POINTS_CAP, Math.round(ratio * 100)));
}

// One person's month. `rows` are that person's resolved results for every period counted in the month (a weekly KPI
// has several). Each KPI's points are the average over its scored periods; the person's score is the average over
// their scored KPIs (a total would reward whoever simply has more KPIs).
function personScore(rows) {
  const byKpi = new Map();
  for (const r of rows) {
    const k = String(r.assignmentId);
    if (!byKpi.has(k)) {
      byKpi.set(k, {
        assignment: k, definition: String(r.definition._id), name: r.definition.name, unit: r.definition.unit,
        direction: r.definition.direction, frequency: r.definition.frequency, periods: []
      });
    }
    byKpi.get(k).periods.push({ periodKey: r.period.key, points: r.points === undefined ? pointsFor(r) : r.points, status: r.status, actual: r.actual, target: r.target });
  }

  const kpis = [...byKpi.values()].map((k) => {
    const scored = k.periods.filter((p) => p.points != null);
    // The latest period carries the KPI's displayed status / value (weekly KPIs show their last week)
    const last = k.periods.slice().sort((a, b) => String(a.periodKey).localeCompare(String(b.periodKey))).pop();
    return {
      assignment: k.assignment, definition: k.definition, name: k.name, unit: k.unit, direction: k.direction, frequency: k.frequency,
      points: scored.length ? Math.round(scored.reduce((s, p) => s + p.points, 0) / scored.length) : null,
      periodsScored: scored.length, periods: k.periods.length,
      status: last.status, actual: last.actual, target: last.target
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const scored = kpis.filter((k) => k.points != null);
  return {
    score: scored.length ? round1(scored.reduce((s, k) => s + k.points, 0) / scored.length) : null,
    kpisScored: scored.length,
    kpisTotal: kpis.length,
    kpis
  };
}

const notRankedReason = (p, minScored) => (p.kpisScored === 0
  ? 'No KPI could be scored yet this month.'
  : `Needs at least ${minScored} scored KPIs to be ranked (has ${p.kpisScored}).`);

// people: [{ user, firstName, lastName, jobRole, score, kpisScored, ... }]. Returns the same objects with `rank`,
// `eligible` and `reason`, sorted: ranked people by score (ties share a rank: 1, 1, 3), then the unranked by name.
function rank(people, { minScored = MIN_SCORED_KPIS } = {}) {
  const name = (p) => `${p.firstName || ''} ${p.lastName || ''}`.trim();
  const eligible = people.filter((p) => p.score != null && p.kpisScored >= minScored)
    .sort((a, b) => b.score - a.score || name(a).localeCompare(name(b)));
  let prevScore = null;
  let prevRank = 0;
  const ranked = eligible.map((p, i) => {
    const r = p.score === prevScore ? prevRank : i + 1;
    prevScore = p.score;
    prevRank = r;
    return { ...p, rank: r, eligible: true, reason: null };
  });
  const unranked = people.filter((p) => !eligible.includes(p))
    .sort((a, b) => name(a).localeCompare(name(b)))
    .map((p) => ({ ...p, rank: null, eligible: false, reason: notRankedReason(p, minScored) }));
  return [...ranked, ...unranked];
}

module.exports = { POINTS_CAP, MIN_SCORED_KPIS, TOP_N, pointsFor, personScore, rank };

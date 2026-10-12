// Aggregations over KPI view models. Pure: no database, no clock.
//
// Rules this file enforces (see the Team & Reports design):
//   - It only ever reads the view models returned by results.resolve(). It never calls status.evaluate() and never
//     computes an actual, so a number here can't differ from the same number on the KPI pages.
//   - The only cross-definition number is summarise(): a COUNT of verdicts. Values (actuals, progress %) are combined
//     only within one KPI definition, and only when that is meaningful (aggregateByDefinition).
//   - Missing data (awaiting / not evaluable / unavailable) is never a zero and never "below target".

const round1 = (n) => Math.round(n * 10) / 10;
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const key = (id) => String(id);

const ADDITIVE_UNITS = ['count', 'currency', 'hours', 'number'];

// ---------------------------------------------------------------------------------------------
// summarise
// ---------------------------------------------------------------------------------------------
function emptyCounts() {
  return { total: 0, good: 0, below: 0, band: 0, bad: 0, awaiting: 0, notEvaluable: 0, unavailable: 0, stale: 0 };
}

function addToCounts(c, row) {
  c.total += 1;
  if (row.bucket === 'good') c.good += 1;
  else if (row.bucket === 'below') {
    c.below += 1;
    if (row.severity === 'band') c.band += 1;
    else if (row.severity === 'bad') c.bad += 1;
  } else if (row.bucket === 'awaiting') c.awaiting += 1;
  else if (row.bucket === 'unavailable') c.unavailable += 1;
  else c.notEvaluable += 1;
  if (row.stale) c.stale += 1;
}

function withOnTarget(c) {
  const of = c.good + c.below;
  return { ...c, onTarget: { n: c.good, of, pct: of > 0 ? round1((c.good / of) * 100) : null } };
}

// Counts per bucket plus "KPIs on target" (n of m). awaiting / notEvaluable / unavailable are NOT in the denominator.
function summarise(rows) {
  const c = emptyCounts();
  for (const r of rows) addToCounts(c, r);
  return withOnTarget(c);
}

// ---------------------------------------------------------------------------------------------
// aggregateByDefinition
// ---------------------------------------------------------------------------------------------
function countsFor(rows) {
  const c = emptyCounts();
  const byStatus = {};
  for (const r of rows) {
    addToCounts(c, r);
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  }
  return { ...c, byStatus };
}

function definitionMethod(def) {
  if (def.teamOutcome) return 'team_outcome';
  if (def.metricKey === 'cards_on_time_rate') return 'pooled_rate';
  if (def.accumulates === true && ADDITIVE_UNITS.includes(def.unit)) return 'sum';
  return 'none';
}

function aggregateGroup(rows, warn) {
  const definition = rows[0].definition;
  const method = definitionMethod(definition);
  const out = { definition, method, value: null, targetTotal: null, included: rows.length, excluded: { n: 0, reason: null }, counts: countsFor(rows) };

  if (method === 'team_outcome') {
    // every owner sees the same number: show it once, never sum it
    const actuals = rows.map((r) => r.actual).filter(isNum);
    if (actuals.length) {
      if (actuals.some((a) => a !== actuals[0])) warn(`team outcome "${definition.name}" has differing actuals; using the first`);
      out.value = actuals[0];
    }
    const targets = rows.map((r) => r.target);
    out.targetTotal = targets.length && targets.every((t) => isNum(t) && t === targets[0]) ? targets[0] : null;
    return out;
  }

  if (method === 'pooled_rate') {
    // pooled from the cards themselves: averaging percentages would weight a 1-card person like a 40-card person
    const usable = rows.filter((r) => r.detail && isNum(r.detail.onTime) && isNum(r.detail.withDeadline));
    const numerator = usable.reduce((s, r) => s + r.detail.onTime, 0);
    const denominator = usable.reduce((s, r) => s + r.detail.withDeadline, 0);
    out.included = usable.length;
    out.excluded = { n: rows.length - usable.length, reason: rows.length - usable.length ? 'no data' : null };
    out.numerator = numerator;
    out.denominator = denominator;
    out.value = denominator > 0 ? round1((numerator / denominator) * 100) : null;
    return out;
  }

  if (method === 'sum') {
    const included = rows.filter((r) => isNum(r.actual));
    out.included = included.length;
    out.excluded = { n: rows.length - included.length, reason: rows.length - included.length ? 'no value' : null };
    out.value = included.length ? included.reduce((s, r) => s + r.actual, 0) : null;
    // a target total only means something if every counted person has a target
    out.targetTotal = included.length && included.every((r) => isNum(r.target)) ? included.reduce((s, r) => s + r.target, 0) : null;
    return out;
  }

  return out; // 'none': values aren't combined (non-accumulating manual KPIs, point-in-time metrics, percent units)
}

function aggregateByDefinition(rows, { warn = (m) => console.warn(`[analytics] ${m}`) } = {}) {
  const groups = new Map();
  for (const r of rows) {
    const k = key(r.definition._id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.values()].map((g) => aggregateGroup(g, warn));
}

// ---------------------------------------------------------------------------------------------
// compare
// ---------------------------------------------------------------------------------------------
// good > below/band > below/bad. Anything not judged (awaiting, not evaluable, unavailable) has no rank.
function rankOf(row) {
  if (row.bucket === 'good') return 2;
  if (row.bucket === 'below') return row.severity === 'bad' ? 0 : 1;
  return null;
}

// The comparison of one row with the same assignment's result in the previous period (or null = not assigned then).
function comparisonFor(row, prevRow) {
  const unit = row.definition.unit;
  if (!prevRow) {
    return { assignmentId: row.assignmentId, prev: null, deltaAbs: null, deltaPct: null, deltaPp: null, statusChange: 'na', targetChanged: false, liveVsFinal: false };
  }
  const prev = { actual: prevRow.actual, status: prevRow.status, bucket: prevRow.bucket, severity: prevRow.severity, target: prevRow.target, state: prevRow.state };
  const bothNumbers = isNum(row.actual) && isNum(prevRow.actual);

  // an unfinished total isn't comparable with a finished one
  const liveVsFinal = row.state === 'open' && prevRow.state === 'closed';
  const valueComparable = bothNumbers && !(liveVsFinal && row.definition.accumulates);

  const deltaAbs = valueComparable ? row.actual - prevRow.actual : null;
  const deltaPct = valueComparable && unit !== 'percent' && prevRow.actual > 0 ? round1(((row.actual - prevRow.actual) / prevRow.actual) * 100) : null;
  const deltaPp = valueComparable && unit === 'percent' ? round1(row.actual - prevRow.actual) : null;

  const a = rankOf(row);
  const b = rankOf(prevRow);
  let statusChange = 'na';
  if (a != null && b != null) statusChange = a > b ? 'improved' : a < b ? 'declined' : 'same';

  return { assignmentId: row.assignmentId, prev, deltaAbs, deltaPct, deltaPp, statusChange, targetChanged: prevRow.target !== row.target, liveVsFinal };
}

// Match by assignment (same assignment, previous period of the same frequency) and return one comparison per current row.
function compare(currentRows, previousRows) {
  const prevByAssignment = new Map(previousRows.map((r) => [r.assignmentId, r]));
  const items = currentRows.map((r) => comparisonFor(r, prevByAssignment.get(r.assignmentId) || null));
  const totals = { improved: 0, declined: 0, same: 0, na: 0 };
  for (const i of items) totals[i.statusChange] += 1;
  return { items, totals };
}

// ---------------------------------------------------------------------------------------------
// completeness (manual KPIs only)
// ---------------------------------------------------------------------------------------------
const CLASSES = ['onTime', 'late', 'notReported', 'pending'];

// Classify one stored result. `onTime` = the first entry arrived before the period ended.
function classify(stored) {
  const first = stored.entries && stored.entries.length ? stored.entries[0] : null;
  if (first) return new Date(first.enteredAt).getTime() < new Date(stored.periodEnd).getTime() ? 'onTime' : 'late';
  return stored.state === 'closed' ? 'notReported' : 'pending';
}

/**
 * storedResults: raw KpiPeriodResult documents (with entries); defsById: Map(definitionId -> definition);
 * staleIds (optional): Set of result ids flagged stale by resolve().
 * Returns { cells: [{ ownerId, periodStart, onTime, late, notReported, pending, stale }], overall: { onTime, of, pct } }
 */
function completeness(storedResults, defsById, staleIds = new Set()) {
  const cells = new Map();
  const overall = { onTime: 0, late: 0, notReported: 0, pending: 0 };
  for (const r of storedResults) {
    const def = defsById.get(key(r.definition));
    if (!def || def.source !== 'manual') continue;
    const cls = classify(r);
    overall[cls] += 1;
    const ck = `${key(r.owner)}|${new Date(r.periodStart).getTime()}`;
    if (!cells.has(ck)) cells.set(ck, { ownerId: key(r.owner), periodStart: r.periodStart, onTime: 0, late: 0, notReported: 0, pending: 0, stale: 0 });
    const cell = cells.get(ck);
    cell[cls] += 1;
    if (staleIds.has(key(r._id))) cell.stale += 1;
  }
  const of = overall.onTime + overall.late + overall.notReported;
  return { cells: [...cells.values()], overall: { ...overall, of, pct: of > 0 ? round1((overall.onTime / of) * 100) : null } };
}

// ---------------------------------------------------------------------------------------------
// trendGrid
// ---------------------------------------------------------------------------------------------
/**
 * periods: [{ start, key, label }] oldest -> newest. rowsByPeriodStart: Map(startMs -> rows).
 * axis 'owner': axisItems are people ({ id, label }); axis 'definition': axisItems are KPI definitions.
 * A cell is a result, "not assigned" (no result for that period) or "before history" (before KPI tracking began).
 */
function trendGrid({ periods, rowsByPeriodStart, axis, historyStart, axisItems }) {
  const idOf = axis === 'owner' ? (r) => (r.owner ? key(r.owner._id) : null) : (r) => key(r.definition._id);
  const historyMs = historyStart ? new Date(historyStart).getTime() : null;

  const rows = axisItems.map((item) => ({
    id: key(item.id),
    label: item.label,
    cells: periods.map((p) => {
      const startMs = new Date(p.start).getTime();
      const hit = (rowsByPeriodStart.get(startMs) || []).find((r) => idOf(r) === key(item.id));
      if (hit) {
        return {
          kind: 'result', status: hit.status, bucket: hit.bucket, severity: hit.severity, actual: hit.actual, target: hit.target,
          unit: hit.definition.unit, assignmentId: hit.assignmentId, periodKey: p.key, state: hit.state
        };
      }
      if (historyMs != null && startMs < historyMs) return { kind: 'before_history', periodKey: p.key };
      return { kind: 'not_assigned', periodKey: p.key };
    })
  }));
  return { periods: periods.map((p) => ({ key: p.key, label: p.label, start: p.start })), rows };
}

// Is `now` inside the period? (the period is still being filled in, so its numbers are live)
const isLive = (period, now) => new Date(period.start).getTime() <= now.getTime() && now.getTime() < new Date(period.end).getTime();

module.exports = { summarise, aggregateByDefinition, compare, comparisonFor, completeness, classify, trendGrid, isLive, rankOf, round1, definitionMethod };

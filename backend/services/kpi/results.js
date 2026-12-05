// Period results: creating them, computing the live view of them (resolve), manual entries and the daily close.
// `resolve` is the single read path: every endpoint that returns a KPI value goes through it, so a number can never
// differ between the My KPIs tab, the Team tab and a detail page.
const mongoose = require('mongoose');
const KpiAssignment = require('../../models/KpiAssignment');
const KpiDefinition = require('../../models/KpiDefinition');
const KpiPeriodResult = require('../../models/KpiPeriodResult');
const User = require('../../models/User');
const AuditLog = require('../../models/AuditLog');
const { AppError } = require('../../middleware/errorHandler');
const { getPeriod, listPeriods } = require('./periods');
const { evaluate, LATE_ENTRY_GRACE_DAYS } = require('./status');
const { CATALOGUE } = require('./metrics');
const { bucketOf, severityOf } = require('./buckets');
const { pointsFor } = require('./points');

const DAY_MS = 24 * 60 * 60 * 1000;
// A period that ended below target can carry a retrospective (services/kpi/retrospectives.js)
const RETRO_STATUSES = ['missed', 'partial', 'not_reported'];
const key = (id) => String(id);
const oid = (id) => new mongoose.Types.ObjectId(String(id));

// ---------------------------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------------------------
const hasPerm = (user, perm) => user && (user.role === 'superadmin' || (user.permissions || []).includes(perm));
const isManager = (user) => hasPerm(user, 'kpis.manage');
const canViewAll = (user) => isManager(user) || hasPerm(user, 'kpis.view_all');

// ---------------------------------------------------------------------------------------------
// Creating results
// ---------------------------------------------------------------------------------------------
function resultSeed(assignment, definition, period) {
  return {
    definition: assignment.definition,
    owner: assignment.owner,
    frequency: definition.frequency,
    periodEnd: period.end,
    effectiveStart: new Date(Math.max(period.start.getTime(), new Date(assignment.startedAt).getTime())),
    target: assignment.target == null ? null : assignment.target,
    tolerancePct: definition.tolerancePct,
    state: 'open',
    entries: []
  };
}

// Idempotent: upsert on the unique {assignment, periodStart}. Returns the (lean) result.
async function ensureResult(assignment, definition, instant = new Date()) {
  const period = getPeriod(definition.frequency, instant);
  try {
    return await KpiPeriodResult.findOneAndUpdate(
      { assignment: assignment._id, periodStart: period.start },
      { $setOnInsert: resultSeed(assignment, definition, period) },
      { upsert: true, new: true, lean: true }
    );
  } catch (err) {
    if (err && err.code === 11000) return KpiPeriodResult.findOne({ assignment: assignment._id, periodStart: period.start }).lean(); // lost a race
    throw err;
  }
}

// Batched version for lists/cron: one bulkWrite for any number of assignments. Returns how many rows were created.
async function ensureForAssignments(assignments, defsById, now) {
  const ops = [];
  for (const a of assignments) {
    const def = defsById.get(key(a.definition));
    if (!def) continue;
    const period = getPeriod(def.frequency, now);
    ops.push({
      updateOne: {
        filter: { assignment: a._id, periodStart: period.start },
        update: { $setOnInsert: resultSeed(a, def, period) },
        upsert: true
      }
    });
  }
  if (!ops.length) return 0;
  try {
    const res = await KpiPeriodResult.bulkWrite(ops, { ordered: false });
    return res.upsertedCount || 0;
  } catch (err) {
    const errors = (err && err.writeErrors) || [];
    if (errors.length && errors.every((e) => (e.err ? e.err.code : e.code) === 11000)) return (err.result && err.result.upsertedCount) || 0; // another process created them first
    throw err;
  }
}

// Daily job (and read paths): a current-period result for every active assignment of an active owner
async function ensureCurrentPeriods(now = new Date()) {
  const assignments = await KpiAssignment.find({ isActive: true }).lean();
  if (!assignments.length) return { created: 0 };
  const [defs, users] = await Promise.all([
    KpiDefinition.find({ _id: { $in: [...new Set(assignments.map((a) => key(a.definition)))] }, isArchived: false }).lean(),
    User.find({ _id: { $in: [...new Set(assignments.map((a) => key(a.owner)))] }, isActive: true }).select('_id').lean()
  ]);
  const defsById = new Map(defs.map((d) => [key(d._id), d]));
  const activeOwners = new Set(users.map((u) => key(u._id)));
  const live = assignments.filter((a) => activeOwners.has(key(a.owner)) && defsById.has(key(a.definition)));
  return { created: await ensureForAssignments(live, defsById, now) };
}

// ---------------------------------------------------------------------------------------------
// Computing values
// ---------------------------------------------------------------------------------------------
const latestEntry = (r) => (r.entries && r.entries.length ? r.entries[r.entries.length - 1] : null);

// Values for a list of results: auto results come from the catalogue (grouped so each metric runs once per
// metric+params+period for ALL owners), manual ones from their latest entry. Returns Map(resultId -> { actual, detail }).
async function computeActuals(results, defsById, now, { live }) {
  const out = new Map();
  const groups = new Map();
  for (const r of results) {
    const def = defsById.get(key(r.definition));
    if (!def) continue;
    if (def.source === 'manual') {
      // The latest entry is the value. Ranged reads (Team / Reports) leave `entries` out for speed; the stored
      // `actual` is always kept equal to the latest entry (entries and corrections set both), so fall back to it.
      const e = latestEntry(r);
      out.set(key(r._id), { actual: e ? e.value : (r.actual == null ? null : r.actual), detail: null });
    } else if (r.state === 'closed' || !live) {
      out.set(key(r._id), { actual: r.actual == null ? null : r.actual, detail: r.detail || null });
    } else {
      const gk = `${def.metricKey}|${JSON.stringify(def.metricParams || {})}|${r.periodStart.getTime()}|${r.periodEnd.getTime()}`;
      if (!groups.has(gk)) groups.set(gk, { def, start: r.periodStart, end: r.periodEnd, owners: new Set(), results: [] });
      const g = groups.get(gk);
      g.owners.add(key(r.owner));
      g.results.push(r);
    }
  }
  await Promise.all([...groups.values()].map(async (g) => {
    const metric = CATALOGUE[g.def.metricKey];
    let values;
    try {
      values = metric
        ? await metric.compute({ ownerIds: [...g.owners].map(oid), start: g.start, end: g.end, asOf: now, params: g.def.metricParams || {} })
        : new Map();
    } catch (err) {
      // One failing metric must not take the whole request (or the close job) down: its rows become "unavailable".
      console.error(`[kpi] metric "${g.def.metricKey}" failed for the period starting ${g.start.toISOString()}:`, err && err.message ? err.message : err);
      for (const r of g.results) out.set(key(r._id), { actual: null, detail: null, unavailable: true });
      return;
    }
    for (const r of g.results) {
      const v = values.get(key(r.owner));
      out.set(key(r._id), { actual: v && v.value != null ? v.value : null, detail: v ? v.detail : null });
    }
  }));
  return out;
}

const userView = (u) => (u ? { _id: u._id, firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole || null } : null);
const DELETED_USER = { _id: null, firstName: 'Deleted', lastName: 'user', jobRole: null, deleted: true };
const UNAVAILABLE_EXPLANATION = "Couldn't be calculated just now. It will be retried automatically.";

function canEditResult(viewer, result, def, now) {
  if (!viewer || !def || def.source !== 'manual') return false;
  if (new Date(result.periodStart) > now) return false;
  if (isManager(viewer)) return true;
  if (key(result.owner) !== key(viewer._id)) return false;
  return now.getTime() < new Date(result.periodEnd).getTime() + LATE_ENTRY_GRACE_DAYS * DAY_MS;
}

// The owner or a KPI manager may write the retrospective of a closed period that ended below target
function canRetro(viewer, result, status) {
  if (!viewer || result.state !== 'closed' || !RETRO_STATUSES.includes(status)) return false;
  return isManager(viewer) || key(result.owner) === key(viewer._id);
}

// Turn stored results into view models (the only shape the API returns for a result).
// ctx: { viewer, defs: Map, owners: Map } (defs/owners are loaded here when not supplied)
async function resolve(results, now = new Date(), ctx = {}) {
  if (!results.length) return [];
  const defsById = ctx.defs || new Map((await KpiDefinition.find({ _id: { $in: [...new Set(results.map((r) => key(r.definition)))] } }).lean()).map((d) => [key(d._id), d]));
  let people = ctx.owners;
  if (!people) {
    const ids = new Set();
    results.forEach((r) => { ids.add(key(r.owner)); if (r.lastUpdatedBy) ids.add(key(r.lastUpdatedBy)); if (r.retrospective && r.retrospective.by) ids.add(key(r.retrospective.by)); });
    people = new Map((await User.find({ _id: { $in: [...ids] } }).select('firstName lastName jobRole').lean()).map((u) => [key(u._id), u]));
  }
  const actuals = await computeActuals(results, defsById, now, { live: true });
  const showDeleted = canViewAll(ctx.viewer);

  return results.map((r) => {
    const def = defsById.get(key(r.definition));
    const metric = def && def.source === 'auto' ? CATALOGUE[def.metricKey] : null;
    const { actual, detail, unavailable } = actuals.get(key(r._id)) || { actual: null, detail: null };
    // An unavailable result is not evaluated: it is neither zero nor a verdict.
    const ev = unavailable
      ? { status: 'unavailable', progressPct: null, expected: null, explanation: UNAVAILABLE_EXPLANATION, stale: false }
      : evaluate({
        actual, target: r.target, direction: def.direction, tolerancePct: r.tolerancePct == null ? def.tolerancePct : r.tolerancePct,
        accumulates: def.accumulates, state: r.state, effectiveStart: r.effectiveStart, periodEnd: r.periodEnd, now,
        unit: def.unit, source: def.source, lastUpdatedAt: r.lastUpdatedAt, frequency: def.frequency, noDataNote: metric && metric.noDataNote
      });
    const status = unavailable ? 'unavailable' : (r.state === 'closed' && r.status ? r.status : ev.status);
    const period = getPeriod(r.frequency, r.periodStart);
    const owner = people.get(key(r.owner));
    const row = {
      id: key(r._id),
      assignmentId: key(r.assignment),
      owner: owner ? userView(owner) : (showDeleted ? DELETED_USER : null),
      definition: {
        _id: key(def._id), name: def.name, description: def.description, unit: def.unit, direction: def.direction,
        accumulates: def.accumulates, source: def.source, metricKey: def.metricKey || null, frequency: def.frequency,
        jobRole: def.jobRole || null, teamOutcome: Boolean(metric && metric.teamOutcome), pointInTime: Boolean(metric && metric.pointInTime),
        isArchived: def.isArchived
      },
      period: {
        start: r.periodStart, end: r.periodEnd, key: period.key, label: period.label,
        effectiveStart: r.effectiveStart, partial: new Date(r.effectiveStart).getTime() > new Date(r.periodStart).getTime()
      },
      state: r.state,
      target: r.target == null ? null : r.target,
      actual,
      detail: detail || null,
      status,
      bucket: bucketOf(status, def.source),
      severity: severityOf(status),
      progressPct: ev.progressPct,
      expected: ev.expected,
      explanation: ev.explanation,
      stale: ev.stale,
      lastUpdatedAt: r.lastUpdatedAt || null,
      lastUpdatedBy: r.lastUpdatedBy ? userView(people.get(key(r.lastUpdatedBy))) : null,
      closedAt: r.closedAt || null,
      canEdit: canEditResult(ctx.viewer, r, def, now),
      retrospective: r.retrospective && r.retrospective.text
        ? { text: r.retrospective.text, at: r.retrospective.at, by: userView(people.get(key(r.retrospective.by))) }
        : null,
      canRetro: canRetro(ctx.viewer, r, status)
    };
    row.points = pointsFor(row); // leaderboard points (services/kpi/points.js); null when the result can't be judged yet
    return row;
  });
}

// ---------------------------------------------------------------------------------------------
// Listing results for a period (used by /my and /results)
// ---------------------------------------------------------------------------------------------
const ATTENTION_ORDER = ['not_reported', 'no_data', 'off_track', 'missed', 'at_risk', 'partial', 'too_early', 'on_track', 'achieved', 'tracking'];
const attentionRank = (row) => {
  if (row.definition.source === 'manual' && (row.status === 'not_reported' || row.status === 'no_data')) return row.status === 'not_reported' ? 0 : 1;
  if (row.stale) return 2;
  const i = ATTENTION_ORDER.indexOf(row.status);
  return 3 + (i < 0 ? ATTENTION_ORDER.length : i);
};
const byAttention = (a, b) => attentionRank(a) - attentionRank(b)
  || `${a.owner ? a.owner.firstName : ''}${a.definition.name}`.localeCompare(`${b.owner ? b.owner.firstName : ''}${b.definition.name}`);

/**
 * All results for `ownerIds` in the period containing `date`. `frequency` limits to one frequency (null = each
 * assignment's own frequency). For the current period, missing results are created first.
 * Returns { rows (view models, sorted by attention), periods: { frequency: period } }.
 */
// Shared by listForOwners and listForPeriods: the owners' active assignments with their (non-archived) definitions,
// and the creation of the current-period result rows for those that are under way.
// `periodFor(definition)` is the period (or null) a live assignment is being listed for; only a period that is
// currently running gets rows created.
async function loadAssignments({ ownerIds, frequency, jobRole, definitionId }) {
  const assignFilter = { owner: { $in: ownerIds }, isActive: true };
  if (definitionId) assignFilter.definition = definitionId;
  const assignments = await KpiAssignment.find(assignFilter).lean();

  const resultDefIds = new Set(assignments.map((a) => key(a.definition)));
  const defsById = new Map((await KpiDefinition.find({ _id: { $in: [...resultDefIds] }, isArchived: false }).lean()).map((d) => [key(d._id), d]));
  const liveAssignments = assignments.filter((a) => {
    const d = defsById.get(key(a.definition));
    return d && (!frequency || d.frequency === frequency) && (!jobRole || d.jobRole === jobRole);
  });
  return { assignments, defsById, liveAssignments };
}

async function ensureRunningPeriods(liveAssignments, defsById, periodFor, now) {
  const toEnsure = liveAssignments.filter((a) => {
    const p = periodFor(defsById.get(key(a.definition)));
    return p && p.start <= now && now < p.end;
  });
  await ensureForAssignments(toEnsure, defsById, now);
}

// The inclusion rule for both read paths: closed results always; open ones only while their assignment is active.
async function selectResults(stored, { assignments, defsById, frequency, jobRole, definitionId }) {
  const activeAssignmentIds = new Set(assignments.map((a) => key(a._id)));
  const missingDefs = [...new Set(stored.map((r) => key(r.definition)))].filter((id) => !defsById.has(id));
  if (missingDefs.length) (await KpiDefinition.find({ _id: { $in: missingDefs } }).lean()).forEach((d) => defsById.set(key(d._id), d));

  return stored.filter((r) => {
    const d = defsById.get(key(r.definition));
    if (!d) return false;
    if (frequency && d.frequency !== frequency) return false;
    if (jobRole && d.jobRole !== jobRole) return false;
    if (definitionId && key(r.definition) !== key(definitionId)) return false;
    return r.state === 'closed' || activeAssignmentIds.has(key(r.assignment));
  });
}

async function listForOwners({ ownerIds, frequency = null, date, now = new Date(), viewer, definitionId = null, jobRole = null, owners = null }) {
  const { assignments, defsById, liveAssignments } = await loadAssignments({ ownerIds, frequency, jobRole, definitionId });

  const frequencies = frequency ? [frequency] : [...new Set(liveAssignments.map((a) => defsById.get(key(a.definition)).frequency))];
  const periods = Object.fromEntries(['weekly', 'monthly', 'quarterly'].filter((f) => !frequency || f === frequency).map((f) => [f, getPeriod(f, date)]));
  // make sure this period's results exist for everything currently assigned (only possible for a period that is under way)
  await ensureRunningPeriods(liveAssignments, defsById, (d) => periods[d.frequency], now);

  // read: results of this period for these owners (ended assignments keep their past results)
  const or = frequencies.map((f) => ({ frequency: f, periodStart: periods[f].start }));
  const stored = or.length ? await KpiPeriodResult.find({ owner: { $in: ownerIds }, $or: or }).lean() : [];

  const results = await selectResults(stored, { assignments, defsById, frequency, jobRole, definitionId });
  const rows = await resolve(results, now, { viewer, defs: defsById, owners });
  rows.sort(byAttention);
  return { rows, periods };
}

/**
 * Results for `ownerIds` over several periods of ONE frequency, in a single indexed query. `periodStarts` are the
 * periods' start instants (use periods.getPeriod / listPeriods). Same inclusion rule and same resolve() as
 * listForOwners, so a number can never differ between screens. Each row keeps `period.start` for bucketing.
 * With includeEntries the stored documents (entries included) come back too, keyed by result id (completeness).
 */
async function listForPeriods({ ownerIds, frequency, periodStarts, viewer, now = new Date(), definitionId = null, jobRole = null, owners = null, includeEntries = false }) {
  if (!ownerIds.length || !periodStarts.length) return { rows: [], stored: new Map() };
  const { assignments, defsById, liveAssignments } = await loadAssignments({ ownerIds, frequency, jobRole, definitionId });

  const current = getPeriod(frequency, now);
  const wantsCurrent = periodStarts.some((d) => new Date(d).getTime() === current.start.getTime());
  if (wantsCurrent) await ensureRunningPeriods(liveAssignments, defsById, () => current, now);

  const query = KpiPeriodResult.find({ owner: { $in: ownerIds }, frequency, periodStart: { $in: periodStarts } });
  const stored = await (includeEntries ? query : query.select('-entries')).lean();

  const results = await selectResults(stored, { assignments, defsById, frequency, jobRole, definitionId });
  const rows = await resolve(results, now, { viewer, defs: defsById, owners });
  return { rows, stored: includeEntries ? new Map(results.map((r) => [key(r._id), r])) : new Map() };
}

// The earliest period start stored for a frequency (when KPI tracking began), or null when there is no history yet.
async function historyStart(frequency) {
  const first = await KpiPeriodResult.findOne({ frequency }).sort({ periodStart: 1 }).select('periodStart').lean();
  return first ? first.periodStart : null;
}

// ---------------------------------------------------------------------------------------------
// Manual entries
// ---------------------------------------------------------------------------------------------
function checkValue(value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new AppError('Enter a valid number.', 400);
  if (unit === 'count' && (!Number.isInteger(value) || value < 0)) throw new AppError('Enter a whole number, zero or more.', 400);
}

async function addEntry(viewer, assignmentId, input, now = new Date()) {
  const assignment = await KpiAssignment.findById(assignmentId).lean();
  if (!assignment) throw new AppError('KPI not found', 404);
  const def = await KpiDefinition.findById(assignment.definition).lean();
  if (!def) throw new AppError('KPI not found', 404);
  if (def.source === 'auto') throw new AppError('This KPI is calculated automatically.', 400);

  const manager = isManager(viewer);
  const isOwner = key(assignment.owner) === key(viewer._id);
  if (!manager && !isOwner) throw new AppError('You can only update your own KPIs.', 403);

  checkValue(input.value, def.unit);
  const note = input.note == null ? '' : String(input.note).trim();
  if (note.length > 300) throw new AppError('The note can be at most 300 characters.', 400);

  // which period: the one asked for, else the current one
  const wanted = input.periodStart ? new Date(input.periodStart) : now;
  if (Number.isNaN(wanted.getTime())) throw new AppError('Choose a valid period.', 400);
  const period = getPeriod(def.frequency, wanted);
  if (period.start > now) throw new AppError("That period hasn't started yet.", 400);
  if (!manager && now.getTime() >= period.end.getTime() + LATE_ENTRY_GRACE_DAYS * DAY_MS) {
    throw new AppError('Updates for this period are closed. Ask a manager to correct it.', 403);
  }

  let result = await KpiPeriodResult.findOne({ assignment: assignment._id, periodStart: period.start }).lean();
  if (!result) {
    if (new Date(assignment.startedAt) >= period.end) throw new AppError('This KPI was not assigned to that person during that period.', 400);
    result = await ensureResult(assignment, def, period.start);
  }

  const late = now.getTime() >= new Date(result.periodEnd).getTime();
  const entry = { value: input.value, note: note || undefined, enteredBy: viewer._id, enteredAt: now, late };
  const ended = late || result.state === 'closed';
  const ev = evaluate({
    actual: input.value, target: result.target, direction: def.direction, tolerancePct: result.tolerancePct == null ? def.tolerancePct : result.tolerancePct,
    accumulates: def.accumulates, state: ended ? 'closed' : 'open', effectiveStart: result.effectiveStart, periodEnd: result.periodEnd, now,
    unit: def.unit, source: 'manual', lastUpdatedAt: now, frequency: def.frequency
  });
  const set = { actual: input.value, lastUpdatedAt: now, lastUpdatedBy: viewer._id, status: ev.status, explanation: ev.explanation };
  if (result.state === 'open' && late) { set.state = 'closed'; set.closedAt = now; } // the period is over; this entry settles it
  const updated = await KpiPeriodResult.findOneAndUpdate({ _id: result._id }, { $set: set, $push: { entries: entry } }, { new: true, lean: true });

  if (!isOwner) {
    await AuditLog.log({
      user: viewer._id, action: 'update', entity: 'kpi', entityId: assignment._id,
      description: `Entered a value of ${input.value} for "${def.name}" (${period.label}) on behalf of the owner`,
      changes: { after: { value: input.value, note: note || null, period: period.key, owner: key(assignment.owner) } }
    });
  }
  return (await resolve([updated], now, { viewer }))[0];
}

// ---------------------------------------------------------------------------------------------
// Closing finished periods (daily job). Idempotent: only 'open' results are touched, and each update re-checks that.
// ---------------------------------------------------------------------------------------------
async function closeDuePeriods(now = new Date()) {
  const due = await KpiPeriodResult.find({ state: 'open', periodEnd: { $lte: now } }).lean();
  if (!due.length) return { closed: 0, skipped: 0 };
  const defsById = new Map((await KpiDefinition.find({ _id: { $in: [...new Set(due.map((r) => key(r.definition)))] } }).lean()).map((d) => [key(d._id), d]));
  const actuals = await computeActuals(due, defsById, now, { live: true });

  const ops = [];
  let skipped = 0;
  for (const r of due) {
    const def = defsById.get(key(r.definition));
    if (!def) continue;
    const { actual, detail, unavailable } = actuals.get(key(r._id)) || { actual: null, detail: null };
    // A metric that couldn't be calculated stays open so the next run retries it (a frozen "no data" would be wrong).
    if (unavailable) { skipped += 1; continue; }
    const metric = def.source === 'auto' ? CATALOGUE[def.metricKey] : null;
    const ev = evaluate({
      actual, target: r.target, direction: def.direction, tolerancePct: r.tolerancePct == null ? def.tolerancePct : r.tolerancePct,
      accumulates: def.accumulates, state: 'closed', effectiveStart: r.effectiveStart, periodEnd: r.periodEnd, now,
      unit: def.unit, source: def.source, lastUpdatedAt: r.lastUpdatedAt, frequency: def.frequency, noDataNote: metric && metric.noDataNote
    });
    ops.push({
      updateOne: {
        filter: { _id: r._id, state: 'open' },
        update: { $set: { state: 'closed', closedAt: now, actual, detail: detail || null, status: ev.status, explanation: ev.explanation, computedAt: now } }
      }
    });
  }
  const res = ops.length ? await KpiPeriodResult.bulkWrite(ops, { ordered: false }) : { modifiedCount: 0 };
  return { closed: res.modifiedCount || 0, skipped };
}

// ---------------------------------------------------------------------------------------------
// Detail page: one assignment, its history and the records behind the selected period
// ---------------------------------------------------------------------------------------------
async function assignmentDetail(viewer, assignmentId, { history = 12, period: periodParam = null } = {}, now = new Date()) {
  const assignment = await KpiAssignment.findById(assignmentId).lean();
  if (!assignment) throw new AppError('KPI not found', 404);
  if (key(assignment.owner) !== key(viewer._id) && !canViewAll(viewer)) throw new AppError('You can only view your own KPIs.', 403);
  const def = await KpiDefinition.findById(assignment.definition).lean();
  if (!def) throw new AppError('KPI not found', 404);

  const n = Math.min(Math.max(parseInt(history, 10) || 12, 1), 36);
  // Make sure the current period exists for a live assignment
  if (assignment.isActive && !def.isArchived) await ensureResult(assignment, def, now);

  const periods = listPeriods(def.frequency, now, n);
  const stored = await KpiPeriodResult.find({ assignment: assignment._id, periodStart: { $in: periods.map((p) => p.start) } }).lean();
  const rows = await resolve(stored, now, { viewer, defs: new Map([[key(def._id), def]]) });
  rows.sort((a, b) => new Date(b.period.start) - new Date(a.period.start));

  const currentStart = getPeriod(def.frequency, now).start.getTime();
  const current = rows.find((r) => new Date(r.period.start).getTime() === currentStart) || null;

  // selected period (by periodStart ISO or key); default: the current one
  let selectedRow = current || rows[0] || null;
  if (periodParam) {
    const hit = rows.find((r) => r.period.key === periodParam || new Date(r.period.start).toISOString() === new Date(periodParam).toISOString());
    if (hit) selectedRow = hit;
  }

  let entries = [];
  let sourceRecords = null;
  if (selectedRow) {
    const stor = stored.find((r) => key(r._id) === selectedRow.id);
    const authorIds = [...new Set((stor.entries || []).map((e) => key(e.enteredBy)))];
    const authors = new Map((await User.find({ _id: { $in: authorIds } }).select('firstName lastName').lean()).map((u) => [key(u._id), u]));
    entries = (stor.entries || []).slice().reverse().map((e) => ({
      value: e.value, note: e.note || null, enteredAt: e.enteredAt, late: Boolean(e.late),
      enteredBy: authors.get(key(e.enteredBy)) ? `${authors.get(key(e.enteredBy)).firstName} ${authors.get(key(e.enteredBy)).lastName}` : 'Deleted user'
    }));
    if (def.source === 'auto' && CATALOGUE[def.metricKey]) {
      const metric = CATALOGUE[def.metricKey];
      const asOf = stor.state === 'closed' && stor.closedAt ? stor.closedAt : now;
      sourceRecords = {
        type: metric.recordsType,
        rows: await metric.sourceRecords({ ownerId: assignment.owner, start: stor.periodStart, end: stor.periodEnd, asOf, params: def.metricParams || {} }),
        asOf: metric.pointInTime ? asOf : null,
        note: metric.retired ? 'Records are not available for retired metrics.' : null
      };
    }
  }

  const owner = await User.findById(assignment.owner).select('firstName lastName jobRole').lean();
  const metric = def.source === 'auto' ? CATALOGUE[def.metricKey] : null;
  const events = await require('./events').list({ definitionId: def._id, from: periods[periods.length - 1].start, to: periods[0].end });
  return {
    assignment: { id: key(assignment._id), owner: owner ? userView(owner) : (canViewAll(viewer) ? DELETED_USER : null), target: assignment.target == null ? null : assignment.target, origin: assignment.origin, isActive: assignment.isActive, startedAt: assignment.startedAt, endedAt: assignment.endedAt },
    definition: {
      _id: key(def._id), name: def.name, description: def.description, unit: def.unit, direction: def.direction, accumulates: def.accumulates,
      source: def.source, metricKey: def.metricKey || null, frequency: def.frequency, jobRole: def.jobRole || null, tolerancePct: def.tolerancePct, isArchived: def.isArchived,
      teamOutcome: Boolean(metric && metric.teamOutcome), pointInTime: Boolean(metric && metric.pointInTime)
    },
    howCalculated: metric ? metric.description : 'Entered manually by the owner.',
    current,
    selected: selectedRow,
    history: rows,
    entries,
    sourceRecords,
    events
  };
}

module.exports = {
  RETRO_STATUSES, isManager, canViewAll,
  ensureResult, ensureForAssignments, ensureCurrentPeriods, closeDuePeriods,
  resolve, listForOwners, listForPeriods, historyStart, addEntry, assignmentDetail, byAttention
};

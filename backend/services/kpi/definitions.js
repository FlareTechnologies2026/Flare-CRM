// The KPI library: creating, editing, archiving and deleting definitions, with the rule that how a KPI is measured is locked
// once it has results (so history can't be silently rewritten).
const KpiDefinition = require('../../models/KpiDefinition');
const KpiAssignment = require('../../models/KpiAssignment');
const KpiPeriodResult = require('../../models/KpiPeriodResult');
const AuditLog = require('../../models/AuditLog');
const { AppError } = require('../../middleware/errorHandler');
const { CATALOGUE, validateParams } = require('./metrics');
const assignments = require('./assignments');
const jobRoles = require('../jobRoles');
const { listForOwners } = require('./results');

const key = (id) => String(id);
const LOCKED_MESSAGE = 'This KPI already has results. Archive it and create a new one to change how it is measured.';
const LOCKED_ROLE_MESSAGE = 'This KPI already has results. Archive it and create a new one to change who it applies to.';
const LOCKED_FIELDS = ['source', 'metricKey', 'metricParams', 'unit', 'direction', 'accumulates', 'frequency'];

const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);

function checkTarget(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new AppError('The target must be a number.', 400);
  return v;
}

// unit/direction/accumulates come from the catalogue for auto KPIs (whatever the client sent is ignored)
function measurement(input) {
  if (input.source === 'auto') {
    const params = validateParams(input.metricKey, input.metricParams);
    const m = CATALOGUE[input.metricKey];
    return { source: 'auto', metricKey: m.key, metricParams: params, unit: m.unit, direction: m.direction, accumulates: m.accumulates };
  }
  if (input.source === 'manual') {
    if (!input.unit || !input.direction || typeof input.accumulates !== 'boolean') {
      throw new AppError('Choose a unit, whether higher or lower is better, and whether the number builds up over the period.', 400);
    }
    return { source: 'manual', metricKey: undefined, metricParams: {}, unit: input.unit, direction: input.direction, accumulates: input.accumulates };
  }
  throw new AppError('Choose how this KPI is measured.', 400);
}

async function create(actor, input, now = new Date()) {
  if (input.jobRole) await jobRoles.assertJobRoleExists(input.jobRole);
  const fields = {
    name: input.name, description: input.description,
    jobRole: input.jobRole || null, frequency: input.frequency || 'monthly',
    ...measurement(input),
    defaultTarget: checkTarget(input.defaultTarget),
    tolerancePct: input.tolerancePct == null ? 10 : input.tolerancePct,
    createdBy: actor._id, updatedBy: actor._id
  };
  const owners = Array.isArray(input.owners) ? input.owners : [];
  if (owners.length && fields.jobRole) throw new AppError('Choose either a job role or specific people, not both.', 400);

  const def = await KpiDefinition.create(fields);
  await AuditLog.log({ user: actor._id, action: 'create', entity: 'kpi', entityId: def._id, description: `Created KPI "${def.name}"`, changes: { after: { jobRole: def.jobRole, source: def.source, metricKey: def.metricKey || null, frequency: def.frequency, defaultTarget: def.defaultTarget } } });

  const lean = def.toObject();
  const failed = [];
  if (def.jobRole) await assignments.syncDefinition(lean, { now, actor });
  for (const o of owners) {
    try { await assignments.addIndividual(actor, lean, o.owner, o.target === undefined ? undefined : o.target, now); } catch (err) { failed.push({ owner: o.owner, message: err.message }); }
  }
  return { definition: lean, failed };
}

async function update(actor, id, input, now = new Date()) {
  const def = await KpiDefinition.findById(id);
  if (!def) throw new AppError('KPI not found', 404);
  if (def.isArchived) throw new AppError('This KPI is archived. Unarchive it to edit it.', 400);

  const hasResults = Boolean(await KpiPeriodResult.exists({ definition: def._id }));

  // Build the measurement as it would be after this edit, to see whether it really changes. For an auto KPI the
  // catalogue decides unit/direction/accumulates, and a manual KPI has no metric, so those client values are ignored.
  const current = def.toObject();
  const incoming = { ...input };
  if ((incoming.source || current.source) === 'auto') { delete incoming.unit; delete incoming.direction; delete incoming.accumulates; }
  else { delete incoming.metricKey; delete incoming.metricParams; }
  const merged = { ...current, ...Object.fromEntries(LOCKED_FIELDS.filter((f) => incoming[f] !== undefined).map((f) => [f, incoming[f]])) };
  const wantsMeasurementChange = LOCKED_FIELDS.some((f) => incoming[f] !== undefined && !same(incoming[f], current[f]));
  const wantsRoleChange = input.jobRole !== undefined && (input.jobRole || null) !== (current.jobRole || null);
  if (wantsRoleChange && input.jobRole) await jobRoles.assertJobRoleExists(input.jobRole);

  if (hasResults && wantsMeasurementChange) throw new AppError(LOCKED_MESSAGE, 400);
  if (hasResults && wantsRoleChange) throw new AppError(LOCKED_ROLE_MESSAGE, 400);

  const before = { name: def.name, description: def.description, defaultTarget: def.defaultTarget, tolerancePct: def.tolerancePct, jobRole: def.jobRole, frequency: def.frequency, metricKey: def.metricKey || null };
  if (input.name !== undefined) def.name = input.name;
  if (input.description !== undefined) def.description = input.description;
  if (input.defaultTarget !== undefined) def.defaultTarget = checkTarget(input.defaultTarget);
  if (input.tolerancePct !== undefined) def.tolerancePct = input.tolerancePct;
  if (wantsMeasurementChange) {
    const m = measurement({ ...merged, source: merged.source });
    def.source = m.source; def.metricKey = m.metricKey; def.metricParams = m.metricParams; def.unit = m.unit; def.direction = m.direction; def.accumulates = m.accumulates;
    if (incoming.frequency !== undefined) def.frequency = incoming.frequency;
  }
  if (wantsRoleChange) def.jobRole = input.jobRole || null;
  def.updatedBy = actor._id;
  await def.save();

  // tolerance changes reach the open results only; closed ones keep what applied
  if (input.tolerancePct !== undefined && input.tolerancePct !== before.tolerancePct) {
    await KpiPeriodResult.updateMany({ definition: def._id, state: 'open' }, { $set: { tolerancePct: def.tolerancePct } });
  }
  // no results yet and the role changed: re-point the role assignments
  if (wantsRoleChange) {
    await KpiAssignment.updateMany({ definition: def._id, isActive: true, origin: 'role' }, { $set: { isActive: false, endedAt: now } });
    await assignments.syncDefinition(def.toObject(), { now, actor });
  }

  await AuditLog.log({
    user: actor._id, action: 'update', entity: 'kpi', entityId: def._id, description: `Edited KPI "${def.name}"`,
    changes: { before, after: { name: def.name, description: def.description, defaultTarget: def.defaultTarget, tolerancePct: def.tolerancePct, jobRole: def.jobRole, frequency: def.frequency, metricKey: def.metricKey || null } }
  });
  return def.toObject();
}

// Ends every active assignment. Open results stay and close at their normal time; nothing is deleted.
async function archive(actor, id, now = new Date()) {
  const def = await KpiDefinition.findById(id);
  if (!def) throw new AppError('KPI not found', 404);
  if (def.isArchived) throw new AppError('This KPI is already archived.', 409);
  def.isArchived = true; def.archivedAt = now; def.updatedBy = actor._id;
  await def.save();
  const res = await KpiAssignment.updateMany({ definition: def._id, isActive: true }, { $set: { isActive: false, endedAt: now } });
  await AuditLog.log({ user: actor._id, action: 'update', entity: 'kpi', entityId: def._id, description: `Archived KPI "${def.name}" (ended ${res.modifiedCount || 0} assignments)` });
  return def.toObject();
}

async function unarchive(actor, id, now = new Date()) {
  const def = await KpiDefinition.findById(id);
  if (!def) throw new AppError('KPI not found', 404);
  if (!def.isArchived) throw new AppError('This KPI is not archived.', 409);
  def.isArchived = false; def.archivedAt = undefined; def.updatedBy = actor._id;
  await def.save();
  const synced = await assignments.syncDefinition(def.toObject(), { now, actor });
  await AuditLog.log({ user: actor._id, action: 'update', entity: 'kpi', entityId: def._id, description: `Unarchived KPI "${def.name}"` });
  return { definition: def.toObject(), restored: synced.created };
}

// Permanently removes a KPI and everything recorded against it: every assignment and every period result (including
// manual entries). Unlike archiving this cannot be undone, so the UI asks for confirmation and recommends archiving.
async function remove(actor, id) {
  const def = await KpiDefinition.findById(id);
  if (!def) throw new AppError('KPI not found', 404);
  // results first, then assignments, then the definition: if this stops part way, running it again finishes the job
  const results = await KpiPeriodResult.deleteMany({ definition: def._id });
  const ended = await KpiAssignment.deleteMany({ definition: def._id });
  await KpiDefinition.deleteOne({ _id: def._id });
  const counts = { assignments: ended.deletedCount || 0, results: results.deletedCount || 0 };
  await AuditLog.log({
    user: actor._id, action: 'delete', entity: 'kpi', entityId: def._id,
    description: `Deleted KPI "${def.name}" (${counts.assignments} assignments and ${counts.results} period results removed)`,
    changes: { before: { name: def.name, jobRole: def.jobRole, source: def.source, metricKey: def.metricKey || null, frequency: def.frequency, isArchived: def.isArchived, ...counts } }
  });
  return { id: key(def._id), ...counts };
}

async function list({ jobRole, archived } = {}) {
  const filter = { isArchived: archived === true || archived === 'true' };
  if (jobRole === 'none') filter.jobRole = null;
  else if (jobRole) filter.jobRole = jobRole;
  const defs = await KpiDefinition.find(filter).sort({ jobRole: 1, name: 1 }).lean();
  const counts = await KpiAssignment.aggregate([
    { $match: { definition: { $in: defs.map((d) => d._id) }, isActive: true } },
    { $group: { _id: '$definition', n: { $sum: 1 } } }
  ]);
  const by = new Map(counts.map((c) => [key(c._id), c.n]));
  const resultCounts = new Map((await KpiPeriodResult.aggregate([
    { $match: { definition: { $in: defs.map((d) => d._id) } } },
    { $group: { _id: '$definition', n: { $sum: 1 } } }
  ])).map((c) => [key(c._id), c.n]));
  return defs.map((d) => ({ ...d, assigneeCount: by.get(key(d._id)) || 0, hasResults: resultCounts.has(key(d._id)), resultCount: resultCounts.get(key(d._id)) || 0 }));
}

// Active assignees of a definition with target and current-period status
async function listAssignments(viewer, id, now = new Date()) {
  const def = await KpiDefinition.findById(id).lean();
  if (!def) throw new AppError('KPI not found', 404);
  const active = await KpiAssignment.find({ definition: def._id, isActive: true }).lean();
  const ownerIds = active.map((a) => a.owner);
  const { rows } = ownerIds.length && !def.isArchived
    ? await listForOwners({ ownerIds, frequency: def.frequency, date: now, now, viewer, definitionId: def._id })
    : { rows: [] };
  const byAssignment = new Map(rows.map((r) => [r.assignmentId, r]));
  const User = require('../../models/User');
  const people = new Map((await User.find({ _id: { $in: ownerIds } }).select('firstName lastName jobRole').lean()).map((u) => [key(u._id), u]));
  return {
    definition: def,
    assignments: active.map((a) => {
      const p = people.get(key(a.owner));
      const r = byAssignment.get(key(a._id));
      return {
        id: key(a._id), origin: a.origin, target: a.target == null ? null : a.target, startedAt: a.startedAt,
        owner: p ? { _id: p._id, firstName: p.firstName, lastName: p.lastName, jobRole: p.jobRole || null } : { _id: null, firstName: 'Deleted', lastName: 'user', jobRole: null, deleted: true },
        status: r ? r.status : null, actual: r ? r.actual : null
      };
    })
  };
}

module.exports = { create, update, archive, unarchive, remove, list, listAssignments, LOCKED_MESSAGE };

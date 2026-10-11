// Who owns which KPI. Role assignments are kept in step with User.jobRole by syncUser/syncDefinition (both idempotent);
// individual assignments are added by hand and survive role changes. Assignments are never deleted, only ended.
const KpiAssignment = require('../../models/KpiAssignment');
const KpiDefinition = require('../../models/KpiDefinition');
const KpiPeriodResult = require('../../models/KpiPeriodResult');
const User = require('../../models/User');
const AuditLog = require('../../models/AuditLog');
const { AppError } = require('../../middleware/errorHandler');
const { ensureForAssignments } = require('./results');

const key = (id) => String(id);
const isDuplicate = (err) => err && (err.code === 11000 || (err.writeErrors || []).some((e) => (e.err ? e.err.code : e.code) === 11000));

// Eligible role members: active, real people (not service accounts)
const eligibleUsers = (jobRole) => ({ jobRole, isActive: true, isServiceAccount: { $ne: true } });

// Insert assignments, tolerating a concurrent run that inserted the same ones (unique partial index). Returns the saved ones.
async function createAssignments(docs, defsById, now) {
  if (!docs.length) return [];
  let saved = [];
  try {
    saved = await KpiAssignment.insertMany(docs, { ordered: false, lean: true });
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    saved = (err.insertedDocs || []).map((d) => (d.toObject ? d.toObject() : d));
  }
  await ensureForAssignments(saved, defsById, now);
  return saved;
}

// Give every eligible user with def.jobRole an assignment (default target) if they lack one
async function syncDefinition(def, { now = new Date(), actor = null } = {}) {
  if (def.isArchived || !def.jobRole) return { created: 0 };
  const users = await User.find(eligibleUsers(def.jobRole)).select('_id').lean();
  if (!users.length) return { created: 0 };
  const have = new Set((await KpiAssignment.find({ definition: def._id, isActive: true, owner: { $in: users.map((u) => u._id) } }).select('owner').lean()).map((a) => key(a.owner)));
  const docs = users.filter((u) => !have.has(key(u._id))).map((u) => ({
    definition: def._id, owner: u._id, target: def.defaultTarget == null ? null : def.defaultTarget,
    origin: 'role', isActive: true, startedAt: now, createdBy: actor ? actor._id || actor : undefined
  }));
  const saved = await createAssignments(docs, new Map([[key(def._id), def]]), now);
  return { created: saved.length };
}

// Bring one user's role assignments in line with their jobRole / active state
async function syncUser(user, { now = new Date() } = {}) {
  const ownerId = user._id;
  const unavailable = !user.isActive || user.isServiceAccount === true;

  if (unavailable) {
    const res = await KpiAssignment.updateMany({ owner: ownerId, isActive: true }, { $set: { isActive: false, endedAt: now } });
    return { ended: res.modifiedCount || 0, created: 0 };
  }

  const active = await KpiAssignment.find({ owner: ownerId, isActive: true, origin: 'role' }).lean();
  const defs = new Map((await KpiDefinition.find({ _id: { $in: active.map((a) => a.definition) } }).select('jobRole isArchived').lean()).map((d) => [key(d._id), d]));
  const stale = active.filter((a) => { const d = defs.get(key(a.definition)); return !d || d.isArchived || d.jobRole !== user.jobRole; });
  let ended = 0;
  if (stale.length) {
    const res = await KpiAssignment.updateMany({ _id: { $in: stale.map((a) => a._id) } }, { $set: { isActive: false, endedAt: now } });
    ended = res.modifiedCount || 0;
  }

  let created = 0;
  if (user.jobRole) {
    const wanted = await KpiDefinition.find({ jobRole: user.jobRole, isArchived: false }).lean();
    const have = new Set((await KpiAssignment.find({ owner: ownerId, isActive: true, definition: { $in: wanted.map((d) => d._id) } }).select('definition').lean()).map((a) => key(a.definition)));
    const missing = wanted.filter((d) => !have.has(key(d._id)));
    const saved = await createAssignments(
      missing.map((d) => ({ definition: d._id, owner: ownerId, target: d.defaultTarget == null ? null : d.defaultTarget, origin: 'role', isActive: true, startedAt: now })),
      new Map(missing.map((d) => [key(d._id), d])), now
    );
    created = saved.length;
  }
  return { ended, created };
}

// Before a user is hard-deleted: end everything they own. Their results stay readable.
async function endUserAssignments(userId, now = new Date()) {
  const res = await KpiAssignment.updateMany({ owner: userId, isActive: true }, { $set: { isActive: false, endedAt: now } });
  return { ended: res.modifiedCount || 0 };
}

// Sync that must never break the request that triggered it
async function safeSyncUser(user) {
  try { return await syncUser(user); } catch (err) { console.error('[kpi] syncUser failed:', err && err.message); return null; }
}

function checkTarget(target) {
  if (target === null || target === undefined) return null;
  if (typeof target !== 'number' || !Number.isFinite(target)) throw new AppError('The target must be a number.', 400);
  return target;
}

async function addIndividual(actor, definition, ownerId, target, now = new Date()) {
  const def = definition._id ? definition : await KpiDefinition.findById(definition).lean();
  if (!def) throw new AppError('KPI not found', 404);
  if (def.isArchived) throw new AppError('This KPI is archived. Unarchive it first.', 400);
  const owner = await User.findById(ownerId).select('firstName lastName isActive isServiceAccount').lean();
  if (!owner) throw new AppError('That person was not found.', 404);
  if (!owner.isActive || owner.isServiceAccount) throw new AppError('That person is not an active team member.', 400);
  const t = target === undefined ? (def.defaultTarget == null ? null : def.defaultTarget) : checkTarget(target);

  let saved;
  try {
    saved = await KpiAssignment.create({ definition: def._id, owner: owner._id, target: t, origin: 'individual', isActive: true, startedAt: now, createdBy: actor._id });
  } catch (err) {
    if (isDuplicate(err)) throw new AppError(`${owner.firstName} ${owner.lastName} already has this KPI.`, 409);
    throw err;
  }
  await ensureForAssignments([saved.toObject()], new Map([[key(def._id), def]]), now);
  await AuditLog.log({ user: actor._id, action: 'assignment_change', entity: 'kpi', entityId: saved._id, description: `Assigned "${def.name}" to ${owner.firstName} ${owner.lastName}`, changes: { after: { owner: key(owner._id), target: t } } });
  return saved.toObject();
}

// New target applies to the open period and future ones. Closed results keep the target that applied.
async function setTarget(actor, assignmentId, target) {
  const t = checkTarget(target);
  const assignment = await KpiAssignment.findById(assignmentId);
  if (!assignment) throw new AppError('KPI assignment not found', 404);
  if (!assignment.isActive) throw new AppError('This assignment has ended.', 400);
  const before = assignment.target == null ? null : assignment.target;
  assignment.target = t;
  await assignment.save();
  await KpiPeriodResult.updateMany({ assignment: assignment._id, state: 'open' }, { $set: { target: t } });
  const def = await KpiDefinition.findById(assignment.definition).select('name').lean();
  await AuditLog.log({
    user: actor._id, action: 'update', entity: 'kpi', entityId: assignment._id,
    description: `Changed the target of "${def ? def.name : 'a KPI'}"`, changes: { before: { target: before }, after: { target: t } }
  });
  return assignment.toObject();
}

async function endAssignment(actor, assignmentId, now = new Date()) {
  const assignment = await KpiAssignment.findOneAndUpdate({ _id: assignmentId, isActive: true }, { $set: { isActive: false, endedAt: now } }, { new: true });
  if (!assignment) {
    if (!(await KpiAssignment.exists({ _id: assignmentId }))) throw new AppError('KPI assignment not found', 404);
    throw new AppError('This assignment has already ended.', 409);
  }
  const def = await KpiDefinition.findById(assignment.definition).select('name').lean();
  await AuditLog.log({ user: actor._id, action: 'assignment_change', entity: 'kpi', entityId: assignment._id, description: `Ended "${def ? def.name : 'a KPI'}" for an owner`, changes: { before: { owner: key(assignment.owner), target: assignment.target } } });
  return assignment.toObject();
}

module.exports = { syncDefinition, syncUser, safeSyncUser, endUserAssignments, addIndividual, setTarget, endAssignment };

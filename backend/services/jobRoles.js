// Job role management: what people do. Mirrors the access-level role service (services/roles.js) in shape, but is a
// separate model and API, and never reads or writes User.role, the Role collection or any permission.
const JobRole = require('../models/JobRole');
const User = require('../models/User');
const KpiDefinition = require('../models/KpiDefinition');
const KpiPeriodResult = require('../models/KpiPeriodResult');
const KpiAssignment = require('../models/KpiAssignment');
const Settings = require('../models/Settings');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');
const kpiAssignments = require('./kpi/assignments');

// The seven job roles that used to be hard-coded. Same keys as before, so every existing User.jobRole and
// KpiDefinition.jobRole stays valid without touching any record.
const SEED_JOB_ROLES = [
  { key: 'project_manager', name: 'Project Manager' },
  { key: 'social_media_manager', name: 'Social Media Manager' },
  { key: 'graphic_designer', name: 'Graphic Designer' },
  { key: 'performance_marketer', name: 'Performance Marketer' },
  { key: 'web_developer', name: 'Web Developer' },
  { key: 'sde', name: 'Software Development Engineer (SDE)' },
  { key: 'influencer_marketing', name: 'Influencer Marketing' }
];
const SEEDED_FLAG = 'job_roles_seeded';

// Insert the original seven job roles if they are missing, ONCE. A flag records that this has happened, so a job role an
// admin later deletes is never brought back (unlike the built-in access levels, these are deletable).
async function ensureSeedJobRoles() {
  if (await Settings.getValue(SEEDED_FLAG, false)) return;
  try {
    await JobRole.insertMany(SEED_JOB_ROLES.map((r) => ({ ...r })), { ordered: false });
  } catch (err) {
    const dupOnly = err && (err.code === 11000 || (err.writeErrors || []).every((e) => e.code === 11000));
    if (!dupOnly) throw err; // already there (another process seeded first, or they exist): fine
  }
  await Settings.setValue(SEEDED_FLAG, true);
}

const slugify = (name) => {
  let s = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36);
  if (!/^[a-z]/.test(s)) s = `role_${s}`.slice(0, 40);
  return s.length >= 2 ? s : 'role_x';
};

async function uniqueKey(name) {
  const base = slugify(name);
  let key = base;
  for (let n = 2; await JobRole.exists({ key }); n += 1) key = `${base.slice(0, 36)}_${n}`;
  return key;
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new AppError('Job role name is required.', 400);
  if (name.length > 40) throw new AppError('Job role name can be at most 40 characters.', 400);
  return name;
}

async function assertNameFree(name, exceptKey = null) {
  const clash = await JobRole.findOne({ nameLower: name.toLowerCase() }).select('key').lean();
  if (clash && clash.key !== exceptKey) throw new AppError('A job role with this name already exists.', 400);
}

const view = (r, userCount = 0, kpiCount = 0) => ({ key: r.key, name: r.name, label: r.name, userCount, kpiCount });

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------
async function listJobRoles() {
  await ensureSeedJobRoles();
  const [roles, users, kpis] = await Promise.all([
    JobRole.find().lean(),
    User.aggregate([{ $match: { jobRole: { $ne: null } } }, { $group: { _id: '$jobRole', n: { $sum: 1 } } }]),
    KpiDefinition.aggregate([{ $match: { jobRole: { $ne: null } } }, { $group: { _id: '$jobRole', n: { $sum: 1 } } }])
  ]);
  const userBy = new Map(users.map((c) => [c._id, c.n]));
  const kpiBy = new Map(kpis.map((c) => [c._id, c.n]));
  return roles.sort((a, b) => a.name.localeCompare(b.name)).map((r) => view(r, userBy.get(r.key) || 0, kpiBy.get(r.key) || 0));
}

// A job role key arriving from a client must exist. Empty means "no job role" and is allowed by callers.
async function assertJobRoleExists(key) {
  await ensureSeedJobRoles();
  const role = typeof key === 'string' && key ? await JobRole.findOne({ key }).lean() : null;
  if (!role) throw new AppError('Choose a valid job role.', 400);
  return role;
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------
async function createJobRole(actor, input) {
  await ensureSeedJobRoles();
  const name = cleanName(input.name);
  await assertNameFree(name);
  const key = await uniqueKey(name);
  let role;
  try {
    role = await JobRole.create({ key, name });
  } catch (err) {
    if (err && err.code === 11000) throw new AppError('A job role with this name already exists.', 400); // lost a race
    throw err;
  }
  await AuditLog.log({ user: actor._id, action: 'create', entity: 'jobrole', description: `Created job role "${name}"` });
  return view(role.toObject());
}

// Rename: only the display name changes (the key is immutable and is what users and KPIs store)
async function renameJobRole(actor, key, input) {
  await ensureSeedJobRoles();
  const role = await JobRole.findOne({ key });
  if (!role) throw new AppError('Job role not found.', 404);
  const name = cleanName(input.name);
  await assertNameFree(name, key);
  const before = role.name;
  role.name = name;
  try {
    await role.save();
  } catch (err) {
    if (err && err.code === 11000) throw new AppError('A job role with this name already exists.', 400);
    throw err;
  }
  if (before !== name) await AuditLog.log({ user: actor._id, action: 'update', entity: 'jobrole', description: `Renamed job role "${before}" to "${name}"` });
  const [userCount, kpiCount] = await Promise.all([User.countDocuments({ jobRole: key }), KpiDefinition.countDocuments({ jobRole: key })]);
  return view(role.toObject(), userCount, kpiCount);
}

/**
 * Remove a job role. If people or KPIs use it, the caller must say what happens to them: { reassignTo: key } moves them to
 * another job role, or { clear: true } clears their job role. Nothing is ever left pointing at a job role that no longer
 * exists. A live KPI that already has results is never silently re-pointed (who it applies to is locked once there is
 * history): archive it first. Archived KPIs keep their history and are updated so they don't point at a removed role.
 */
async function removeJobRole(actor, key, { reassignTo, clear } = {}, now = new Date()) {
  await ensureSeedJobRoles();
  const role = await JobRole.findOne({ key });
  if (!role) throw new AppError('Job role not found.', 404);

  const [userIds, defs] = await Promise.all([
    User.find({ jobRole: key }).select('_id').lean(),
    KpiDefinition.find({ jobRole: key }).lean()
  ]);
  const inUse = userIds.length + defs.length;

  if (reassignTo && clear) throw new AppError('Either move people to another job role or clear their job role, not both.', 400);
  if (inUse > 0 && !reassignTo && !clear) {
    const parts = [];
    if (userIds.length) parts.push(`${userIds.length} ${userIds.length === 1 ? 'person' : 'people'}`);
    if (defs.length) parts.push(`${defs.length} KPI${defs.length === 1 ? '' : 's'}`);
    const err = new AppError(`${parts.join(' and ')} ${userIds.length + defs.length === 1 ? 'uses' : 'use'} this job role. Choose another job role to move them to, or clear it, before removing it.`, 409);
    err.errorCode = 'JOB_ROLE_IN_USE';
    throw err;
  }
  let target = null;
  if (reassignTo) {
    if (reassignTo === key) throw new AppError('Choose a different job role to move people to.', 400);
    target = await JobRole.findOne({ key: reassignTo }).lean();
    if (!target) throw new AppError('Choose a valid job role to move people to.', 400);
  }
  const nextKey = target ? target.key : null;

  // check everything before changing anything
  const liveDefs = defs.filter((d) => !d.isArchived);
  const withHistory = liveDefs.length ? new Set((await KpiPeriodResult.distinct('definition', { definition: { $in: liveDefs.map((d) => d._id) } })).map(String)) : new Set();
  const blocked = liveDefs.filter((d) => withHistory.has(String(d._id)));
  if (blocked.length) {
    const names = blocked.slice(0, 3).map((d) => `"${d.name}"`).join(', ');
    const err = new AppError(`${blocked.length === 1 ? 'A KPI that applies to this job role has' : `${blocked.length} KPIs that apply to this job role have`} results (${names}${blocked.length > 3 ? ', …' : ''}). Archive ${blocked.length === 1 ? 'it' : 'them'} first, then remove the job role.`, 409);
    err.errorCode = 'JOB_ROLE_HAS_KPI_HISTORY';
    throw err;
  }

  // 1) KPIs. A live KPI without results is re-pointed (its role assignments follow); an archived one just keeps history.
  for (const d of liveDefs) {
    await KpiDefinition.updateOne({ _id: d._id }, { $set: { jobRole: nextKey, updatedBy: actor._id } });
    await KpiAssignment.updateMany({ definition: d._id, isActive: true, origin: 'role' }, { $set: { isActive: false, endedAt: now } });
    if (nextKey) await kpiAssignments.syncDefinition({ ...d, jobRole: nextKey }, { now, actor });
  }
  const archivedIds = defs.filter((d) => d.isArchived).map((d) => d._id);
  if (archivedIds.length) await KpiDefinition.updateMany({ _id: { $in: archivedIds } }, { $set: { jobRole: nextKey } });

  // 2) people (their role KPIs follow their new job role)
  let moved = 0;
  if (userIds.length) {
    const res = await User.updateMany({ jobRole: key }, { $set: { jobRole: nextKey } });
    moved = res.modifiedCount || 0;
    const users = await User.find({ _id: { $in: userIds.map((u) => u._id) } });
    for (const u of users) await kpiAssignments.safeSyncUser(u);
  }

  // 3) only now remove the job role itself, so a failure above never leaves a reference to a missing job role
  await JobRole.deleteOne({ _id: role._id });
  await AuditLog.log({
    user: actor._id, action: 'delete', entity: 'jobrole',
    description: `Removed job role "${role.name}"${inUse ? `; ${nextKey ? `moved to ${nextKey}` : 'cleared'}: ${userIds.length} user(s), ${defs.length} KPI(s)` : ''}`
  });
  return { removed: key, users: moved, kpis: defs.length };
}

module.exports = {
  SEED_JOB_ROLES,
  ensureSeedJobRoles, listJobRoles, assertJobRoleExists,
  createJobRole, renameJobRole, removeJobRole
};

// Role management: the rules for creating, editing and removing roles, and the lookups the rest of the app uses to turn a
// role into default permissions. Authorisation itself is unchanged: the server still checks the permissions stored on
// the user (and lets superadmin through). A role is where those permissions come from when it is assigned.
const Role = require('../models/Role');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');
const { PERMISSIONS, withoutRetired } = require('../utils/permissions');
const ACCESS_LEVEL_DEFAULTS = require('../utils/accessLevelDefaults');

const SUPERADMIN = 'superadmin';

// The built-in roles, in display order. Permissions start from the long-standing defaults in accessLevelDefaults.js.
const SYSTEM_ROLES = [
  { key: 'superadmin', name: 'Super Admin', description: 'Full system access with delete privileges and user management', permissions: [] },
  { key: 'admin', name: 'Admin', description: 'Full CRUD on every module except User Management and Settings', permissions: ACCESS_LEVEL_DEFAULTS.admin },
  { key: 'fte', name: 'Full Time (FTE)', description: 'Leads, clients, boards, expenses, and leave', permissions: ACCESS_LEVEL_DEFAULTS.fte },
  { key: 'intern', name: 'Intern', description: 'Leads, clients, boards, and leave', permissions: ACCESS_LEVEL_DEFAULTS.intern }
];
const SYSTEM_KEYS = SYSTEM_ROLES.map((r) => r.key);

// Make sure the built-in roles exist. Inserts only what is missing, so edits to them are never overwritten.
async function ensureSystemRoles() {
  const have = new Set((await Role.find({ key: { $in: SYSTEM_KEYS } }).select('key').lean()).map((r) => r.key));
  if (have.size === SYSTEM_KEYS.length) return;
  const missing = SYSTEM_ROLES.filter((r) => !have.has(r.key));
  try {
    await Role.insertMany(missing.map((r) => ({ ...r, isSystem: true })), { ordered: false });
  } catch (err) {
    if (!(err && (err.code === 11000 || (err.writeErrors || []).every((e) => e.code === 11000)))) throw err; // another process seeded first
  }
}

const slugify = (name) => {
  let s = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36);
  if (!/^[a-z]/.test(s)) s = `role_${s}`.slice(0, 40);
  return s.length >= 2 ? s : 'role_x';
};

async function uniqueKey(name) {
  const base = slugify(name);
  let key = base;
  for (let n = 2; await Role.exists({ key }); n += 1) key = `${base.slice(0, 36)}_${n}`;
  return key;
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new AppError('Role name is required.', 400);
  if (name.length > 40) throw new AppError('Role name can be at most 40 characters.', 400);
  return name;
}

function cleanDescription(value) {
  const d = value == null ? '' : String(value).trim();
  if (d.length > 200) throw new AppError('Description can be at most 200 characters.', 400);
  return d;
}

function cleanPermissions(value) {
  if (!Array.isArray(value)) throw new AppError('Permissions must be a list.', 400);
  value = withoutRetired(value); // permissions of the removed Projects feature are dropped, not an error
  const unknown = value.filter((p) => !PERMISSIONS.includes(p));
  if (unknown.length) throw new AppError(`Unknown permission: ${unknown[0]}.`, 400);
  return PERMISSIONS.filter((p) => value.includes(p)); // de-duplicated, in catalogue order
}

async function assertNameFree(name, exceptKey = null) {
  const clash = await Role.findOne({ nameLower: name.toLowerCase() }).select('key').lean();
  if (clash && clash.key !== exceptKey) throw new AppError('A role with this name already exists.', 400);
}

const view = (r, userCount = 0) => ({
  key: r.key, name: r.name, description: r.description || '', permissions: r.permissions || [],
  isSystem: Boolean(r.isSystem), locked: r.key === SUPERADMIN, userCount
});

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------
async function listRoles() {
  await ensureSystemRoles();
  const [roles, counts] = await Promise.all([
    Role.find().lean(),
    User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }])
  ]);
  const byRole = new Map(counts.map((c) => [c._id, c.n]));
  const order = (r) => { const i = SYSTEM_KEYS.indexOf(r.key); return i >= 0 ? i : SYSTEM_KEYS.length; };
  return roles
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))
    .map((r) => view(r, byRole.get(r.key) || 0));
}

// The role a user holds, or throws a readable 400 (used wherever a role key arrives from a client)
async function assertRoleExists(key) {
  await ensureSystemRoles();
  const role = typeof key === 'string' && key ? await Role.findOne({ key }).lean() : null;
  if (!role) throw new AppError('Choose a valid role.', 400);
  return role;
}

// Default permissions for a role key. superadmin has none stored (it bypasses checks). An unknown key falls back to
// the long-standing built-in defaults (or nothing) so a stray value can never grant access.
async function defaultPermissionsFor(key) {
  if (key === SUPERADMIN) return [];
  await ensureSystemRoles();
  const role = await Role.findOne({ key }).select('permissions').lean();
  return role ? role.permissions : (ACCESS_LEVEL_DEFAULTS[key] || []);
}

async function roleNameFor(key) {
  if (!key) return null;
  await ensureSystemRoles();
  const role = await Role.findOne({ key }).select('name').lean();
  return role ? role.name : null;
}

// ---------------------------------------------------------------------------------------------
// Writing (superadmin only, enforced at the route)
// ---------------------------------------------------------------------------------------------
async function createRole(actor, input) {
  await ensureSystemRoles();
  const name = cleanName(input.name);
  const description = cleanDescription(input.description);
  const permissions = cleanPermissions(input.permissions || []);
  await assertNameFree(name);
  const key = await uniqueKey(name);
  let role;
  try {
    role = await Role.create({ key, name, description, permissions, isSystem: false });
  } catch (err) {
    if (err && err.code === 11000) throw new AppError('A role with this name already exists.', 400); // lost a race
    throw err;
  }
  await AuditLog.log({ user: actor._id, action: 'create', entity: 'role', description: `Created role "${name}" (${permissions.length} permissions)` });
  return view(role.toObject(), 0);
}

async function updateRole(actor, key, input) {
  await ensureSystemRoles();
  const role = await Role.findOne({ key });
  if (!role) throw new AppError('Role not found.', 404);
  if (key === SUPERADMIN) throw new AppError('The Super Admin role is built in and cannot be changed.', 400);

  const before = { name: role.name, permissions: role.permissions.length };
  if (input.name !== undefined) {
    const name = cleanName(input.name);
    await assertNameFree(name, key);
    role.name = name;
  }
  if (input.description !== undefined) role.description = cleanDescription(input.description);
  let permissionsChanged = false;
  if (input.permissions !== undefined) {
    const next = cleanPermissions(input.permissions);
    permissionsChanged = next.length !== role.permissions.length || next.some((p) => !role.permissions.includes(p));
    role.permissions = next;
  }
  try {
    await role.save();
  } catch (err) {
    if (err && err.code === 11000) throw new AppError('A role with this name already exists.', 400);
    throw err;
  }

  // Optionally push the new permission set onto the people who already hold this role. By default existing users keep
  // what they have (they may have been fine-tuned individually); the set applies to new assignments and resets.
  let updatedUsers = 0;
  if (permissionsChanged && input.applyToUsers === true) {
    const res = await User.updateMany({ role: key }, { $set: { permissions: role.permissions } });
    updatedUsers = res.modifiedCount || 0;
  }
  await AuditLog.log({
    user: actor._id, action: 'update', entity: 'role',
    description: `Updated role "${before.name}"${role.name !== before.name ? ` (renamed to "${role.name}")` : ''}${permissionsChanged ? `; permissions ${before.permissions} → ${role.permissions.length}${input.applyToUsers === true ? `, applied to ${updatedUsers} user(s)` : ''}` : ''}`
  });
  const userCount = await User.countDocuments({ role: key });
  return { role: view(role.toObject(), userCount), updatedUsers };
}

async function removeRole(actor, key, { reassignTo } = {}) {
  await ensureSystemRoles();
  const role = await Role.findOne({ key });
  if (!role) throw new AppError('Role not found.', 404);
  if (role.isSystem) throw new AppError(`"${role.name}" is a built-in role and cannot be removed.`, 400);

  const inUse = await User.countDocuments({ role: key });
  let reassigned = 0;
  if (inUse > 0) {
    if (!reassignTo) {
      const err = new AppError(`${inUse} ${inUse === 1 ? 'person has' : 'people have'} this role. Choose a role to move them to before removing it.`, 409);
      err.errorCode = 'ROLE_IN_USE';
      err.userCount = inUse;
      throw err;
    }
    if (reassignTo === key) throw new AppError('Choose a different role to move people to.', 400);
    if (reassignTo === SUPERADMIN) throw new AppError('People cannot be moved to Super Admin when a role is removed.', 400);
    const target = await Role.findOne({ key: reassignTo }).lean();
    if (!target) throw new AppError('Choose a valid role to move people to.', 400);
    // moving people takes the new role's permissions, exactly like changing someone's role in User Management
    const res = await User.updateMany({ role: key }, { $set: { role: target.key, permissions: target.permissions } });
    reassigned = res.modifiedCount || 0;
  }
  await Role.deleteOne({ _id: role._id });
  await AuditLog.log({ user: actor._id, action: 'delete', entity: 'role', description: `Removed role "${role.name}"${reassigned ? `; moved ${reassigned} user(s) to ${reassignTo}` : ''}` });
  return { removed: key, reassigned };
}

// Never leave the CRM without an active superadmin
async function assertNotLastSuperadmin(userId) {
  const others = await User.countDocuments({ role: SUPERADMIN, isActive: true, _id: { $ne: userId } });
  if (others === 0) throw new AppError('This is the only active Super Admin. Make someone else a Super Admin first.', 400);
}

module.exports = {
  SUPERADMIN, SYSTEM_KEYS,
  ensureSystemRoles, listRoles, assertRoleExists, defaultPermissionsFor, roleNameFor,
  createRole, updateRole, removeRole, assertNotLastSuperadmin, cleanPermissions
};

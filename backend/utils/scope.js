const ADMIN_ROLES = ['superadmin', 'admin'];

const isAdmin = (user) => !!user && ADMIN_ROLES.includes(user.role);

// Walks a dot-path through an object, descending into arrays.
// Returns a flat array of leaf values found at that path.
const collectAtPath = (obj, path) => {
  if (obj == null) return [];
  let current = [obj];
  for (const key of path.split('.')) {
    const next = [];
    for (const item of current) {
      if (item == null) continue;
      const v = item[key];
      if (Array.isArray(v)) {
        for (const el of v) next.push(el);
      } else if (v != null) {
        next.push(v);
      }
    }
    current = next;
  }
  return current;
};

// Ownership-based scoping removed (RBAC audit, buildspec-24). Module + CRUD
// permission — enforced by `checkPermission` at the route level — is now the sole
// authorization boundary for view/edit/delete. These two functions are kept
// (rather than removed) so every existing call site across the controllers keeps
// working unchanged; they now simply confirm the request is authenticated, since
// the real permission check already happened before the controller ran.
const buildScopeFilter = (user, fields) => {
  return {};
};
const canAccessRecord = (user, record, fields) => {
  return !!user && !!record;
};

// Same shape, but returns a $match clause suitable for aggregation pipelines.
const scopeMatchStage = (user, fields) => buildScopeFilter(user, fields);

module.exports = {
  ADMIN_ROLES,
  isAdmin,
  buildScopeFilter,
  scopeMatchStage,
  canAccessRecord
};

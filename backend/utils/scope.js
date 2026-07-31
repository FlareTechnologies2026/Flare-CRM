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

// Build a Mongo filter that restricts results to records the user "owns"
// via one of the given fields. Admins get an empty filter (no scoping).
//
// Example: buildScopeFilter(req.user, ['assignedTo', 'createdBy'])
//   → admin:    {}
//   → sales:    { $or: [{ assignedTo: <id> }, { createdBy: <id> }] }
const buildScopeFilter = (user, fields) => {
  if (isAdmin(user)) return {};
  if (!user) return { _id: null }; // no user → match nothing
  const arr = Array.isArray(fields) ? fields : [fields];
  if (arr.length === 1) return { [arr[0]]: user._id };
  return { $or: arr.map((f) => ({ [f]: user._id })) };
};

// Same shape, but returns a $match clause suitable for aggregation pipelines.
const scopeMatchStage = (user, fields) => buildScopeFilter(user, fields);

// Check whether a fetched record is accessible to this user via any of
// the given ownership fields. Admins always pass.
const canAccessRecord = (user, record, fields) => {
  if (!user || !record) return false;
  if (isAdmin(user)) return true;
  const uid = user._id.toString();
  const arr = Array.isArray(fields) ? fields : [fields];
  return arr.some((path) => {
    const values = collectAtPath(record, path);
    return values.some((v) => {
      if (v == null) return false;
      const id = v._id ? v._id.toString() : v.toString();
      return id === uid;
    });
  });
};

module.exports = {
  ADMIN_ROLES,
  isAdmin,
  buildScopeFilter,
  scopeMatchStage,
  canAccessRecord
};

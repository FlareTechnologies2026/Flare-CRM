// Who analytics covers: active people who are not service accounts. Deactivated users, deleted users and service
// accounts never appear in Team or Reports (their stored KPI history stays reachable from the KPI pages).
const User = require('../../models/User');

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * filter: { jobRole, ownerId, ids (array of id strings), q (name search) }
 * Returns lean users { _id, firstName, lastName, jobRole, role }, sorted by name.
 */
async function activePeople({ jobRole = null, ownerId = null, ids = null, q = '' } = {}) {
  const filter = { isActive: true, isServiceAccount: { $ne: true } };
  if (jobRole) filter.jobRole = jobRole;
  if (ownerId) filter._id = ownerId;
  if (ids) {
    if (ownerId) {
      if (!ids.includes(String(ownerId))) return [];
    } else {
      filter._id = { $in: ids };
    }
  }
  const term = String(q || '').trim();
  if (term) {
    const source = escapeRegex(term);
    filter.$and = [{
      $or: [
        { firstName: { $regex: source, $options: 'i' } },
        { lastName: { $regex: source, $options: 'i' } },
        { $expr: { $regexMatch: { input: { $concat: ['$firstName', ' ', '$lastName'] }, regex: source, options: 'i' } } }
      ]
    }];
  }
  const people = await User.find(filter).select('firstName lastName jobRole role').lean();
  return people.sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
}

const personName = (u) => `${u.firstName} ${u.lastName}`;

module.exports = { activePeople, personName, escapeRegex };

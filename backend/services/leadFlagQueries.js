// Database-backed side of the data-quality flags: the filter for each flag (including "possible duplicate", which
// needs a lookup across leads) and the counts shown above the list. Pure per-lead checks live in utils/leadFlags.js.
const Lead = require('../models/Lead');
const { FLAG_KEYS, FLAGS, flagFilter } = require('../utils/leadFlags');
const { duplicateLeadIds } = require('./leadDuplicates');

const ALL_FLAG_KEYS = [...FLAG_KEYS, 'possible_duplicate'];
const FLAG_LABELS = { ...Object.fromEntries(FLAG_KEYS.map((k) => [k, FLAGS[k].label])), possible_duplicate: 'Possible duplicate' };

// Mongo filter for a flag key, or null when the key is unknown. `dupIds` can be passed to avoid recomputing it.
async function flagQuery(key, dupIds) {
  if (key === 'possible_duplicate') {
    const ids = dupIds || await duplicateLeadIds();
    return { _id: { $in: [...ids] } };
  }
  return flagFilter(key);
}

// { needs_owner: 3, ... } for the leads matching `baseFilter` (the list's own filters, minus the flag itself).
async function flagCounts(baseFilter) {
  const dupIds = await duplicateLeadIds();
  const entries = await Promise.all(ALL_FLAG_KEYS.map(async (key) => {
    const q = await flagQuery(key, dupIds);
    return [key, await Lead.countDocuments({ $and: [baseFilter, q] })];
  }));
  return Object.fromEntries(entries);
}

module.exports = { ALL_FLAG_KEYS, FLAG_LABELS, flagQuery, flagCounts };

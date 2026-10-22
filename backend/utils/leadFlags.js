// Data-quality flags. Computed, never stored: they clear themselves when the data is fixed.
// Each flag has a per-lead evaluator and the equivalent Mongo filter. "Possible duplicate" needs a query
// against other leads, so it is added with the duplicate keys in a later step.
const { LEAD_CATEGORIES } = require('./leadCategories');
const { OPEN_STAGES, isOpen, stageQuery } = require('./leadStages');
const { isPlaceholderEmail, placeholderEmailFilter } = require('./placeholderEmail');

const FLAGS = {
  needs_owner: {
    label: 'Needs owner',
    test: (lead) => !lead.assignedTo,
    filter: () => ({ $or: [{ assignedTo: null }, { assignedTo: { $exists: false } }] })
  },
  needs_category: {
    label: 'Needs category',
    test: (lead) => !LEAD_CATEGORIES.includes(lead.category),
    filter: () => ({ category: { $nin: LEAD_CATEGORIES } })
  },
  needs_real_email: {
    label: 'Needs real email',
    test: (lead) => isPlaceholderEmail(lead.email, lead.tags),
    filter: () => placeholderEmailFilter()
  },
  needs_follow_up_date: {
    label: 'Needs follow-up date',
    test: (lead) => isOpen(lead.stage) && !lead.nextFollowUpDate,
    filter: () => ({ stage: stageQuery(OPEN_STAGES), $or: [{ nextFollowUpDate: null }, { nextFollowUpDate: { $exists: false } }, { nextFollowUpDate: '' }] })
  }
};

const FLAG_KEYS = Object.keys(FLAGS);

// Keys of the flags a lead currently has.
const evaluateFlags = (lead) => FLAG_KEYS.filter((k) => FLAGS[k].test(lead));

// Mongo filter for one flag key, or null for an unknown key.
const flagFilter = (key) => (FLAGS[key] ? FLAGS[key].filter() : null);

module.exports = { FLAGS, FLAG_KEYS, evaluateFlags, flagFilter };

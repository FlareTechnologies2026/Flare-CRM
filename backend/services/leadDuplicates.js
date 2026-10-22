// Possible duplicate leads: another active lead with the same email, phone number or LinkedIn profile.
// A company name alone never counts, placeholder emails are ignored, and a pair a person has marked "not a duplicate"
// (on either lead) is left out. Nothing here deletes, merges or edits a lead.
const Lead = require('../models/Lead');
const { isPlaceholderEmail, realEmailFilter } = require('../utils/placeholderEmail');

const sameId = (a, b) => String(a) === String(b);
const dismissedBetween = (a, b) =>
  (a.dismissedDuplicates || []).some((id) => sameId(id, b._id)) || (b.dismissedDuplicates || []).some((id) => sameId(id, a._id));

const nameOf = (l) => l.fullName || l.company;

// Which of the three keys two leads share (first match wins in this order).
const matchingField = (lead, other) => {
  if (!isPlaceholderEmail(lead.email, lead.tags) && lead.email && lead.email === other.email) return 'email';
  if (lead.phoneKey && lead.phoneKey === other.phoneKey) return 'phone';
  if (lead.linkedinKey && lead.linkedinKey === other.linkedinKey) return 'linkedin';
  return null;
};

// Duplicates of one lead: [{ id, name, matching }]
async function findDuplicatesOf(lead) {
  const or = [];
  if (lead.email && !isPlaceholderEmail(lead.email, lead.tags)) or.push({ email: lead.email });
  if (lead.phoneKey) or.push({ phoneKey: lead.phoneKey });
  if (lead.linkedinKey) or.push({ linkedinKey: lead.linkedinKey });
  if (!or.length) return [];
  const others = await Lead.find({ _id: { $ne: lead._id }, isActive: true, $or: or });
  return others
    .filter((o) => !dismissedBetween(lead, o))
    .map((o) => ({ id: o._id, name: nameOf(o), matching: matchingField(lead, o) }))
    .filter((d) => d.matching);
}

// Ids of every active lead that currently has at least one live duplicate.
async function duplicateLeadIds() {
  const groups = [];
  const collect = async (field, extra = {}) => {
    const rows = await Lead.aggregate([
      { $match: { isActive: true, [field]: { $exists: true, $nin: [null, ''] }, ...extra } },
      { $group: { _id: `$${field}`, ids: { $push: '$_id' } } },
      { $match: { 'ids.1': { $exists: true } } }
    ]);
    rows.forEach((r) => groups.push(r.ids));
  };
  await collect('email', realEmailFilter());
  await collect('phoneKey');
  await collect('linkedinKey');
  if (!groups.length) return new Set();

  const everyId = [...new Set(groups.flat().map(String))];
  const docs = await Lead.find({ _id: { $in: everyId } }).select('dismissedDuplicates');
  const byId = new Map(docs.map((d) => [String(d._id), d]));

  const result = new Set();
  for (const ids of groups) {
    for (const a of ids) {
      if (result.has(String(a))) continue;
      const live = ids.some((b) => !sameId(a, b) && byId.get(String(a)) && byId.get(String(b)) && !dismissedBetween(byId.get(String(a)), byId.get(String(b))));
      if (live) result.add(String(a));
    }
  }
  return result;
}

module.exports = { findDuplicatesOf, duplicateLeadIds, matchingField };

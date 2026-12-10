const mongoose = require('mongoose');
const Lead = require('../models/Lead');
const Investor = require('../models/Investor');
const { isValidEmail } = require('../utils/broadcastEmail');
const { escapeRegex } = require('../utils/helpers');
const { LEAD_CATEGORIES, categoryFilter } = require('../utils/leadCategories');
const { stageQuery, normalizeStage } = require('../utils/leadStages');
const { isPlaceholderEmail, realEmailFilter } = require('../utils/placeholderEmail');

// Who a lead broadcast may never reach: Won leads (they are clients now) and leads with a placeholder email.
// Lost leads stay eligible. One definition for every audience path below.
const eligibleLeadFilter = () => ({ $and: [{ stage: { $nin: stageQuery('won').$in } }, realEmailFilter()] });
const leadExclusionReason = (r) => {
  if (normalizeStage(r.stage) === 'won') return 'Won lead (already a client)';
  if (isPlaceholderEmail(r.email, r.tags)) return 'placeholder email';
  return null;
};

// Who a broadcast goes to = manual addresses + selected Leads + selected Investors, resolved into ONE list
// of unique, validated addresses. This module is the single place that does the resolving; the preview shown
// in the wizard and the real send both go through resolveSelection().

const MAX_MANUAL_RECIPIENTS = 10;
const MAX_IMPORTED_RECIPIENTS = 5000; // rows kept from one CSV import (same order of size as "select all")
const MAX_IMPORTED_NAME = 200;
const MAX_SELECT_ALL = 5000; // upper bound for "select all matching" so one click can't pull in an unbounded set
const KINDS = { lead: Lead, investor: Investor };

// Trim + lower-case only. Dots and +tags in the local part are NOT touched: they are significant for some providers.
const normalizeEmail = (e) => String(e == null ? '' : e).trim().toLowerCase();

const httpError = (statusCode, message, errors) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.isOperational = true;
  if (errors) err.errors = errors;
  return err;
};

// Validates the manual field: normalises, removes duplicates, rejects invalid addresses and enforces the
// 10-unique-address limit. Throws a 400 with a `manualEmails` field error; returns the clean list.
function cleanManualEmails(input) {
  const seen = new Set();
  const invalid = [];
  const emails = [];
  for (const raw of input || []) {
    const email = normalizeEmail(raw);
    if (!email) continue;
    if (!isValidEmail(email)) { invalid.push(email); continue; }
    if (!seen.has(email)) { seen.add(email); emails.push(email); }
  }
  if (invalid.length) {
    const message = `Not a valid email address: ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? '…' : ''}`;
    throw httpError(400, message, [{ field: 'manualEmails', message }]);
  }
  if (emails.length > MAX_MANUAL_RECIPIENTS) {
    const message = `You can add up to ${MAX_MANUAL_RECIPIENTS} email addresses manually. Select the rest from Leads and Investors.`;
    throw httpError(400, message, [{ field: 'manualEmails', message }]);
  }
  return emails;
}

// Validates CSV-imported contacts ({email, name}): normalises, drops duplicates (first row wins), rejects invalid
// addresses and enforces the import limit. Throws a 400 with an `importedContacts` field error; returns the clean list.
function cleanImportedContacts(input) {
  const seen = new Set();
  const invalid = [];
  const contacts = [];
  for (const row of input || []) {
    const email = normalizeEmail(row && row.email);
    if (!email) continue;
    if (!isValidEmail(email)) { invalid.push(email); continue; }
    if (seen.has(email)) continue;
    seen.add(email);
    contacts.push({ email, name: String((row && row.name) || '').trim().slice(0, MAX_IMPORTED_NAME) });
  }
  if (invalid.length) {
    const message = `Not a valid email address in the imported file: ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? '…' : ''}`;
    throw httpError(400, message, [{ field: 'importedContacts', message }]);
  }
  if (contacts.length > MAX_IMPORTED_RECIPIENTS) {
    const message = `You can import up to ${MAX_IMPORTED_RECIPIENTS.toLocaleString('en')} contacts from a file.`;
    throw httpError(400, message, [{ field: 'importedContacts', message }]);
  }
  return contacts;
}

// The first word of an imported name is used for {{first_name}}.
const firstNameOf = (name) => String(name || '').trim().split(/\s+/)[0] || undefined;

const uniqueIds = (ids) => [...new Set((ids || []).map(String))].filter((id) => mongoose.isValidObjectId(id));

const displayName = (r) => `${r.firstName || ''} ${r.lastName || ''}`.trim() || r.company || r.email;

// Resolves a selection into recipients.
//  - manual addresses are always included (they never create CRM records);
//  - selected records are loaded fresh from the database (archived/deleted ones are skipped, records without a
//    usable email are excluded and reported);
//  - everything is de-duplicated by normalised email, so an address that appears as a manual entry, a Lead and
//    an Investor still yields ONE recipient. Precedence for the personalised first name: Lead, then Investor,
//    then (for a manual address that happens to exist in the CRM) the matching CRM record.
async function resolveSelection({ manualEmails = [], leadIds = [], investorIds = [], importedContacts = [] }) {
  const manual = [...new Set(manualEmails.map(normalizeEmail).filter(isValidEmail))];
  const importedByEmail = new Map();
  for (const c of importedContacts || []) {
    const email = normalizeEmail(c && c.email);
    if (isValidEmail(email) && !importedByEmail.has(email)) importedByEmail.set(email, String((c && c.name) || '').trim());
  }
  const imported = [...importedByEmail.keys()];
  const lIds = uniqueIds(leadIds);
  const iIds = uniqueIds(investorIds);

  const [leads, investors] = await Promise.all([
    lIds.length ? Lead.find({ _id: { $in: lIds }, isActive: true }).select('email firstName lastName company entityType stage tags').sort({ _id: 1 }).lean() : [],
    iIds.length ? Investor.find({ _id: { $in: iIds }, isActive: true }).select('email firstName lastName company entityType').sort({ _id: 1 }).lean() : [],
  ]);

  const excluded = [];
  const byEmail = new Map();
  let leadCount = 0;
  let investorCount = 0;

  const addRecord = (kind, r) => {
    const why = kind === 'lead' ? leadExclusionReason(r) : null;
    if (why) {
      excluded.push({ id: String(r._id), kind, name: displayName(r), reason: why });
      return;
    }
    const email = normalizeEmail(r.email);
    if (!isValidEmail(email)) {
      excluded.push({ id: String(r._id), kind, name: displayName(r), reason: 'no valid email address' });
      return;
    }
    if (kind === 'lead') leadCount++; else investorCount++;
    if (byEmail.has(email)) {
      // Already covered by an earlier source: still ONE email, but both records get the history entry.
      const existing = byEmail.get(email);
      if (kind === 'lead' && !existing.lead) existing.lead = r._id;
      if (kind === 'investor' && !existing.investor) existing.investor = r._id;
      return;
    }
    byEmail.set(email, {
      email,
      source: kind,
      firstName: r.entityType === 'company' ? undefined : r.firstName,
      lead: kind === 'lead' ? r._id : undefined,
      investor: kind === 'investor' ? r._id : undefined,
    });
  };
  leads.forEach((r) => addRecord('lead', r));
  investors.forEach((r) => addRecord('investor', r));

  const foundLeadIds = new Set(leads.map((r) => String(r._id)));
  const foundInvestorIds = new Set(investors.map((r) => String(r._id)));
  lIds.filter((id) => !foundLeadIds.has(id)).forEach((id) => excluded.push({ id, kind: 'lead', reason: 'no longer available' }));
  iIds.filter((id) => !foundInvestorIds.has(id)).forEach((id) => excluded.push({ id, kind: 'investor', reason: 'no longer available' }));

  // Manual addresses: included once each; if the address is already in the CRM, borrow its first name.
  const existingMap = await findExisting([...new Set([...manual, ...imported])]);
  for (const email of manual) {
    if (byEmail.has(email)) continue;
    const known = existingMap.get(email);
    byEmail.set(email, { email, source: 'manual', firstName: known ? known.firstName : undefined });
  }
  // Imported (CSV) contacts: the name from the file wins over the CRM's; they are stored as 'manual' deliveries.
  for (const email of imported) {
    if (byEmail.has(email)) continue;
    const known = existingMap.get(email);
    byEmail.set(email, { email, source: 'manual', firstName: firstNameOf(importedByEmail.get(email)) || (known ? known.firstName : undefined) });
  }

  const recipients = [...byEmail.values()];
  const entries = manual.length + imported.length + leadCount + investorCount;
  return {
    recipients,
    existingManual: manual.filter((e) => existingMap.has(e)),
    excluded,
    summary: {
      manual: manual.length,
      leads: leadCount,
      investors: investorCount,
      imported: imported.length,
      unique: recipients.length,
      duplicatesRemoved: entries - recipients.length,
      excluded: excluded.length,
    },
  };
}

// Which of these (normalised) addresses already belong to an active Lead or Investor? Map email -> {firstName}.
async function findExisting(emails) {
  const map = new Map();
  if (!emails.length) return map;
  const [leads, investors] = await Promise.all([
    Lead.find({ email: { $in: emails }, isActive: true, ...eligibleLeadFilter() }).select('email firstName entityType').lean(),
    Investor.find({ email: { $in: emails }, isActive: true }).select('email firstName entityType').lean(),
  ]);
  for (const r of [...leads, ...investors]) {
    const e = normalizeEmail(r.email);
    if (!map.has(e)) map.set(e, { firstName: r.entityType === 'company' ? undefined : r.firstName });
  }
  return map;
}

const toItem = (kind, r) => ({
  category: kind === 'lead' && LEAD_CATEGORIES.includes(r.category) ? r.category : null,
  id: String(r._id),
  kind,
  entityType: r.entityType === 'company' ? 'company' : 'individual',
  name: displayName(r),
  company: r.company || '',
  email: r.email || '',
  hasValidEmail: isValidEmail(normalizeEmail(r.email)),
});

function searchFilter(search) {
  const filter = { isActive: true };
  const term = String(search || '').trim().slice(0, 100);
  if (term) {
    const rx = { $regex: escapeRegex(term), $options: 'i' };
    filter.$or = [{ firstName: rx }, { lastName: rx }, { email: rx }, { company: rx }];
    // "first last" typed in full
    const parts = term.split(/\s+/);
    if (parts.length === 2) {
      const a = { $regex: escapeRegex(parts[0]), $options: 'i' };
      const b = { $regex: escapeRegex(parts[1]), $options: 'i' };
      filter.$or.push({ $and: [{ firstName: a }, { lastName: b }] });
    }
  }
  return filter;
}

// One page of selectable records of a kind, for the picker.
async function searchRecipients({ kind, search, category, page = 1, limit = 50 }) {
  const Model = KINDS[kind];
  if (!Model) throw httpError(400, 'Unknown recipient type');
  const lim = Math.min(Math.max(parseInt(limit) || 50, 1), 100);
  const pg = Math.max(parseInt(page) || 1, 1);
  const base = searchFilter(search);
  // Category only applies to Leads. Investors never have one. 'all'/missing shows every lead (including unclassified ones).
  const eligible = kind === 'lead' ? eligibleLeadFilter() : null;
  const filter = kind === 'lead' ? { ...base, ...(categoryFilter(category) || {}), ...eligible } : base;
  const [rows, total, categoryCounts, skipped] = await Promise.all([
    Model.find(filter).select('firstName lastName company email entityType category').sort({ createdAt: -1, _id: 1 }).skip((pg - 1) * lim).limit(lim).lean(),
    Model.countDocuments(filter),
    kind === 'lead' ? leadCategoryCounts({ ...base, ...eligible }) : null,
    kind === 'lead' ? skippedLeadCounts({ ...base, ...(categoryFilter(category) || {}) }) : null,
  ]);
  return { items: rows.map((r) => toItem(kind, r)), total, page: pg, limit: lim, hasMore: pg * lim < total, ...(categoryCounts ? { categoryCounts } : {}), ...(skipped ? { skipped } : {}) };
}

// Leads the picker leaves out for the current search and tab, so the person can see why ("37 skipped: placeholder email").
async function skippedLeadCounts(filter) {
  const [won, placeholder] = await Promise.all([
    Lead.countDocuments({ ...filter, stage: stageQuery('won') }),
    Lead.countDocuments({ ...filter, stage: { $nin: stageQuery('won').$in }, ...{ $or: realEmailFilter().$nor } }),
  ]);
  return { won, placeholderEmail: placeholder };
}

// How many leads fall in each category for the current search (the category tabs show these).
async function leadCategoryCounts(baseFilter) {
  const groups = await Lead.aggregate([{ $match: baseFilter }, { $group: { _id: '$category', n: { $sum: 1 } } }]);
  const counts = { all: 0, ...Object.fromEntries(LEAD_CATEGORIES.map((c) => [c, 0])), uncategorized: 0 };
  for (const g of groups) {
    counts.all += g.n;
    if (LEAD_CATEGORIES.includes(g._id)) counts[g._id] += g.n; else counts.uncategorized += g.n;
  }
  return counts;
}

// Every selectable (valid-email) record matching the current tab + search, capped. This is what "Select all" selects.
async function matchingRecipients({ kind, search, category }) {
  const Model = KINDS[kind];
  if (!Model) throw httpError(400, 'Unknown recipient type');
  // "Select all" on the All view only covers leads that HAVE a category: unclassified (legacy) leads are never
  // swept in by a bulk action; they have to be chosen on purpose (their own filter, or one by one).
  const wanted = kind === 'lead' ? categoryFilter(category) || categoryFilter('categorized') : null;
  const filter = { ...searchFilter(search), ...(wanted || {}), ...(kind === 'lead' ? eligibleLeadFilter() : {}) };
  const [rows, total] = await Promise.all([
    Model.find(filter).select('firstName lastName company email entityType category').sort({ createdAt: -1, _id: 1 }).limit(MAX_SELECT_ALL + 1).lean(),
    Model.countDocuments(filter),
  ]);
  const items = rows.slice(0, MAX_SELECT_ALL).map((r) => toItem(kind, r));
  return { items: items.filter((i) => i.hasValidEmail), total, truncated: rows.length > MAX_SELECT_ALL, cap: MAX_SELECT_ALL };
}

module.exports = {
  MAX_MANUAL_RECIPIENTS,
  MAX_IMPORTED_RECIPIENTS,
  MAX_SELECT_ALL,
  leadCategoryCounts,
  normalizeEmail,
  cleanManualEmails,
  cleanImportedContacts,
  uniqueIds,
  resolveSelection,
  findExisting,
  searchRecipients,
  matchingRecipients,
  eligibleLeadFilter,
};

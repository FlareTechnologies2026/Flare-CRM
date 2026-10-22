const Lead = require('../models/Lead');
const Client = require('../models/Client');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery, escapeRegex } = require('../utils/helpers');
const { buildScopeFilter, canAccessRecord } = require('../utils/scope');
const { categoryFilter } = require('../utils/leadCategories');
const emailActivity = require('../services/emailActivity');
const documentFiles = require('../services/documentFiles');
const fileStorage = require('../services/fileStorage');
const { limits } = require('../utils/documentLimits');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const { OPEN_STAGES, normalizeStage, isOpen, stageLabel, stageQuery, stageExpr } = require('../utils/leadStages');
const { todayKey, addDays, isPastKey, isFutureKey } = require('../utils/istDate');
const {
  isSuperadmin, isOwner, canEditLead, canDeleteLead, canAssignLead, isAssignableUser, editDeniedMessage
} = require('../utils/leadAccess');
const { getUsdToInr } = require('../utils/exchangeRate');
const { schemas } = require('../middleware/validate');
const { findDuplicatesOf } = require('../services/leadDuplicates');
const { flagQuery, flagCounts } = require('../services/leadFlagQueries');
const { followUpFilter } = require('../utils/followUp');
const { notifyAssigned, notifyTakenAway, notifySuperadminChange, notifyImported } = require('../utils/leadNotifications');

const LEAD_OWNERSHIP_FIELDS = ['assignedTo'];

// A company lead is just the organisation: any person fields sent along are discarded.
const stripPersonFields = (body) => {
  delete body.firstName;
  delete body.lastName;
  delete body.jobTitle;
};

const userCanCreateClient = (user) =>
  user.role === 'superadmin' || (user.permissions || []).includes('clients.create');

// Leads that were "won" before this change were deleted on conversion; now the lead stays, as Won, linked to its client.
const markLeadWon = async (lead, client, user) => {
  if (normalizeStage(lead.stage) === 'won' && lead.convertedToClient && lead.wonDate) return;
  const previousStage = normalizeStage(lead.stage);
  lead.stage = 'won';
  lead.wonDate = lead.wonDate || new Date();
  lead.convertedToClient = client._id;
  lead.$locals.stageChange = { by: user._id };
  lead.activities.push({
    type: 'status_change',
    description: `Stage changed from ${stageLabel(previousStage)} to Won. Client created: ${client.companyName}`,
    user: user._id,
    metadata: { previousStage, newStage: 'won', clientId: client._id }
  });
  await lead.save();
  await AuditLog.log({
    user: user._id, action: 'status_change', entity: 'lead', entityId: lead._id,
    description: `Lead marked Won and converted to client ${client.companyName}`,
    metadata: { previousStage, newStage: 'won', clientId: client._id }
  });
};

/**
 * Create the client for a lead and mark the lead Won. The lead is kept (linked to the client), never deleted.
 * Idempotent via Client.convertedFromLead (unique sparse index): a repeat returns the existing client and changes nothing.
 */
const convertLeadToClientRecord = async (lead, user) => {
  let existing = await Client.findOne({ convertedFromLead: lead._id });
  if (!existing && lead.convertedToClient) {
    existing = await Client.findById(lead.convertedToClient);
  }
  if (existing) {
    await markLeadWon(lead, existing, user);
    return { client: existing, alreadyConverted: true, leadDeleted: false };
  }

  if (!lead.company?.trim()) {
    throw new AppError(
      'Could not convert lead to client: company name is required. Please update the lead and try again.',
      400
    );
  }
  const isCompany = lead.entityType === 'company';
  if (!lead.email?.trim() || (!isCompany && (!lead.firstName?.trim() || !lead.lastName?.trim()))) {
    throw new AppError(
      'Could not convert lead to client: contact name and email are required. Please update the lead and try again.',
      400
    );
  }

  const notesParts = [];
  if (lead.requirements?.trim()) notesParts.push(`Requirements:\n${lead.requirements.trim()}`);
  if (lead.notes?.trim()) notesParts.push(lead.notes.trim());

  let client;
  try {
    client = await Client.create({
      companyName: lead.company.trim(),
      industry: lead.industry,
      companySize: lead.companySize,
      website: lead.website,
      // A company lead has no person: its general address becomes the contact, named after the company,
      // so quote/invoice emails (which address the primary contact) keep working.
      contacts: [{
        firstName: isCompany ? lead.company.trim() : lead.firstName.trim(),
        lastName: isCompany ? 'Contact' : lead.lastName.trim(),
        email: lead.email.trim(),
        phone: lead.phone,
        jobTitle: isCompany ? undefined : lead.jobTitle,
        isPrimary: true
      }],
      source: 'lead_conversion',
      convertedFromLead: lead._id,
      accountManager: lead.assignedTo,
      allocatedBudget: lead.estimatedBudget?.max ?? null,
      notes: notesParts.length ? notesParts.join('\n\n') : undefined,
      // Every field is copied (links and files alike). A file's bytes stay where they are: the entry keeps the same key.
      documentation: (lead.documentation || []).map((d) => {
        const { _id, createdAt, updatedAt, ...entry } = d.toObject();
        return entry;
      }),
      tags: lead.tags
    });
  } catch (err) {
    if (err.code === 11000) {
      // Race: another request already created the client for this lead
      existing = await Client.findOne({ convertedFromLead: lead._id });
      if (existing) {
        const fresh = await Lead.findById(lead._id);
        await markLeadWon(fresh || lead, existing, user);
        return { client: existing, alreadyConverted: true, leadDeleted: false };
      }
      // Unique companyName conflict with an unrelated client
      throw new AppError(
        'Could not convert lead to client: a client with this company name already exists. Please update the lead company name or link the existing client.',
        400
      );
    }
    throw err;
  }

  await markLeadWon(lead, client, user);
  return { client, alreadyConverted: false, leadDeleted: false };
};

// A date that is being set or changed may not be in the past (today in IST is fine). An unchanged legacy value is left alone.
const assertNotPast = (body, lead, fields) => {
  const labels = { expectedCloseDate: 'Expected close date', nextFollowUpDate: 'Next follow-up date' };
  fields.forEach((f) => {
    if (body[f] && body[f] !== lead?.[f] && isPastKey(body[f])) {
      throw new AppError(`${labels[f]} cannot be in the past`, 400);
    }
  });
};

const loadAssignee = async (id) => {
  const user = await User.findById(id).select('firstName lastName email isActive isServiceAccount');
  if (!isAssignableUser(user)) {
    throw new AppError('The owner must be an active team member', 400);
  }
  return user;
};

const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');

// Only the owner or a superadmin may change a lead (viewing is open to everyone with leads.view).
const assertCanEdit = async (user, lead) => {
  if (canEditLead(user, lead)) return;
  const owner = lead.assignedTo ? await User.findById(lead.assignedTo).select('firstName lastName') : null;
  throw new AppError(editDeniedMessage(lead, personName(owner)), 403);
};

// A superadmin changing someone else's lead leaves an audit entry and tells the owner, once per request.
const recordSuperadminEdit = async (user, lead, changes) => {
  if (!isSuperadmin(user) || !lead.assignedTo || isOwner(user, lead) || !changes.length) return;
  await AuditLog.log({
    user: user._id, action: 'update', entity: 'lead', entityId: lead._id,
    description: `Superadmin changed another owner's lead: ${changes.join('; ')}`
  });
  const owner = await User.findById(lead.assignedTo).select('firstName lastName email isActive isServiceAccount');
  notifySuperadminChange(lead, owner, user, changes);
};

const CURRENCY_SYMBOL = { INR: '₹', USD: '$' };
const formatMoney = (amount, currency) => `${CURRENCY_SYMBOL[currency] || ''}${Number(amount).toLocaleString(currency === 'USD' ? 'en-US' : 'en-IN')}`;

// Sets the lead's current proposal (one per lead; a change overwrites it) and writes a system activity for every
// field that changed. `incoming` holds the fields being set; the rest keep their saved value.
const applyProposal = (lead, incoming, user) => {
  const before = { amount: lead.proposal?.amount, currency: lead.proposal?.currency, date: lead.proposal?.date };
  const after = { ...before, ...incoming };
  if (!after.currency) after.currency = 'INR';
  if (!(after.amount > 0) || !after.date) {
    throw new AppError('A proposal needs an amount and a date', 400);
  }
  if (isFutureKey(after.date)) {
    throw new AppError('Proposal date cannot be in the future', 400);
  }
  const money = (p) => formatMoney(p.amount, p.currency);
  const notes = [];
  if (before.amount === undefined || before.amount === null) {
    notes.push(`Proposal added: ${money(after)} on ${after.date}`);
  } else {
    if (before.amount !== after.amount || before.currency !== after.currency) {
      notes.push(`Proposal amount changed from ${money(before)} to ${money(after)}`);
    }
    if (before.date !== after.date) notes.push(`Proposal date changed from ${before.date} to ${after.date}`);
  }
  lead.proposal = after;
  notes.forEach((description) => lead.activities.push({
    type: 'proposal',
    description,
    user: user._id,
    metadata: { before, after }
  }));
  return notes;
};

const MANUAL_TYPES = ['note', 'call', 'email', 'whatsapp', 'meeting'];
// These need the next follow-up date in the same request (a note does not)
const INTERACTION_TYPES = ['call', 'email', 'whatsapp', 'meeting'];

// Moves the lead's next follow-up date and records it, so a lead cannot be silently pushed forward forever.
// A closed (Won/Lost) lead needs no follow-up, so nothing is stored for it.
const applyFollowUp = (lead, date, user) => {
  if (!isOpen(lead.stage) || !date || date === lead.nextFollowUpDate) return false;
  assertNotPast({ nextFollowUpDate: date }, lead, ['nextFollowUpDate']);
  const previous = lead.nextFollowUpDate;
  lead.nextFollowUpDate = date;
  lead.activities.push({
    type: 'follow_up',
    description: previous ? `Next follow-up moved from ${previous} to ${date}` : `Next follow-up set to ${date}`,
    user: user._id,
    metadata: { previous: previous || null, next: date }
  });
  return true;
};

const humanize = (key) => key.replace(/([A-Z])/g, ' $1').toLowerCase();

const WON_EXPLANATION = 'This lead is Won and its client already exists, so it cannot move to another stage. '
  + 'If it was marked Won by mistake, its owner (with delete permission) or a superadmin can delete it from the lead page; '
  + 'that removes it from conversion and average-days reports. If the deal later falls through, update the client record instead.';

// @desc    Get all leads
// @route   GET /api/leads
// @access  Private
exports.getLeads = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  // Build filter — non-admins only see leads assigned to them
  const filter = { isActive: true, ...buildScopeFilter(req.user, LEAD_OWNERSHIP_FIELDS) };

  // Records created before entityType existed have no value: they are individuals.
  if (req.query.entityType === 'company') filter.entityType = 'company';
  else if (req.query.entityType === 'individual') filter.entityType = { $ne: 'company' };

  Object.assign(filter, categoryFilter(req.query.category) || {});

  // Open leads only, unless asked for another view or a specific stage (won/lost are kept, never hidden away for good)
  const view = ['open', 'won', 'lost', 'all'].includes(req.query.view) ? req.query.view : 'open';
  if (req.query.stage) filter.stage = stageQuery(req.query.stage);
  else if (view === 'open') filter.stage = stageQuery(OPEN_STAGES);
  else if (view !== 'all') filter.stage = stageQuery(view);
  if (req.query.source) filter.source = req.query.source;
  if (req.query.priority) filter.priority = req.query.priority;
  if (req.query.assignedTo === 'unassigned') filter.assignedTo = null;
  else if (req.query.assignedTo) filter.assignedTo = req.query.assignedTo;
  if (req.query.servicesInterested) {
    filter.servicesInterested = { $in: req.query.servicesInterested.split(',') };
  }

  // Search
  if (req.query.search) {
    const searchQuery = buildSearchQuery(escapeRegex(req.query.search), [
      'firstName', 'lastName', 'email', 'company', 'phone'
    ]);
    Object.assign(filter, searchQuery);
  }

  // Date filters
  if (req.query.createdFrom) {
    filter.createdAt = { ...filter.createdAt, $gte: new Date(req.query.createdFrom) };
  }
  if (req.query.createdTo) {
    filter.createdAt = { ...filter.createdAt, $lte: new Date(req.query.createdTo) };
  }

  // Score filter
  if (req.query.minScore) {
    filter.score = { ...filter.score, $gte: parseInt(req.query.minScore) };
  }

  // Flag and follow-up filters are combined with $and so they never collide with the search's own $or
  const extra = [];
  if (req.query.flag) {
    const q = await flagQuery(req.query.flag);
    if (q) extra.push(q);
  }
  if (req.query.followUp === 'this_week') {
    extra.push({ ...followUpFilter('upcoming'), nextFollowUpDate: { $gte: addDays(todayKey(), 0), $lte: addDays(todayKey(), 6) } });
  } else if (req.query.followUp) {
    const q = followUpFilter(req.query.followUp);
    if (q) extra.push(q);
  }
  if (extra.length) filter.$and = extra;

  const populate = (q) => q
    .populate('assignedTo', 'firstName lastName email avatar')
    .populate('servicesInterested', 'name code');

  let leads;
  let total;
  if (req.query.sort === 'followUp') {
    // Soonest follow-up first (overdue ahead of upcoming); leads with no date go last
    const dated = { ...filter, $and: [...(filter.$and || []), { nextFollowUpDate: { $gt: '' } }] };
    const undated = { ...filter, $and: [...(filter.$and || []), { $or: [{ nextFollowUpDate: null }, { nextFollowUpDate: { $exists: false } }, { nextFollowUpDate: '' }] }] };
    const [datedCount, undatedCount] = await Promise.all([Lead.countDocuments(dated), Lead.countDocuments(undated)]);
    total = datedCount + undatedCount;
    leads = [];
    if (skip < datedCount) {
      leads = await populate(Lead.find(dated)).sort({ nextFollowUpDate: 1, createdAt: -1 }).skip(skip).limit(limit);
    }
    if (leads.length < limit) {
      const undatedSkip = Math.max(0, skip - datedCount);
      const rest = await populate(Lead.find(undated)).sort({ createdAt: -1 }).skip(undatedSkip).limit(limit - leads.length);
      leads = leads.concat(rest);
    }
  } else {
    const sort = buildSort(req.query.sort, req.query.order);
    [leads, total] = await Promise.all([
      populate(Lead.find(filter)).sort(sort).skip(skip).limit(limit),
      Lead.countDocuments(filter)
    ]);
  }

  res.status(200).json({
    success: true,
    ...paginationResponse(leads, total, page, limit)
  });
});

// @desc    Get single lead
// @route   GET /api/leads/:id
// @access  Private
exports.getLead = asyncHandler(async (req, res, next) => {
  const lead = await Lead.findById(req.params.id)
    .populate('assignedTo', 'firstName lastName email avatar phone')
    .populate('servicesInterested', 'name code description')
    .populate('activities.user', 'firstName lastName avatar')
    .populate('stageHistory.changedBy', 'firstName lastName');

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this lead', 403));
  }

  // Other active leads with the same email, phone number or LinkedIn profile (warning only)
  const possibleDuplicates = await findDuplicatesOf(lead);

  res.status(200).json({
    success: true,
    data: lead,
    possibleDuplicates
  });
});

// Documentation entries live on the lead document, so every lookup is scoped to the lead in the URL.
const loadLeadForDocumentation = async (req, next, verb = 'modify') => {
  const lead = await Lead.findById(req.params.id);
  if (!lead) {
    next(new AppError('Lead not found', 404));
    return null;
  }
  if (verb === 'view') {
    if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
      next(new AppError('Not authorized to view this lead', 403));
      return null;
    }
    return lead;
  }
  try {
    await assertCanEdit(req.user, lead);
  } catch (err) {
    next(err);
    return null;
  }
  return lead;
};

// @desc    Add documentation entry to lead
// @route   POST /api/leads/:id/documentation
// @access  Private
exports.addDocumentation = asyncHandler(async (req, res, next) => {
  const lead = await loadLeadForDocumentation(req, next);
  if (!lead) return;
  lead.documentation.push({
    title: req.body.title,
    driveLink: req.body.driveLink,
    description: req.body.description || ''
  });
  await lead.save();
  await recordSuperadminEdit(req.user, lead, ['Added a documentation link']);
  res.status(201).json({ success: true, data: lead.documentation });
});

// @desc    Upload a PDF to the lead's documentation
// @route   POST /api/leads/:id/documentation/file   (multipart: file, title?, description?)
// @access  Private
exports.addDocumentationFile = asyncHandler(async (req, res, next) => {
  const lead = await loadLeadForDocumentation(req, next);
  if (!lead) return;
  const file = documentFiles.checkUpload(req.file);
  const max = limits().maxPerRecord;
  if (documentFiles.fileCount(lead.documentation) >= max) {
    return next(new AppError(`A lead can have at most ${max} uploaded files. Remove one first.`, 400));
  }
  await documentFiles.assertCapacity(file.buffer.length);

  const title = (req.body.title || file.filename.replace(/\.pdf$/i, '')).trim().slice(0, 100);
  const { entry, stored } = await documentFiles.storeEntry({ file, title, description: req.body.description || '', user: req.user });
  try {
    lead.documentation.push(entry);
    await lead.save();
  } catch (err) {
    // Don't leave the bytes behind when the lead couldn't be saved.
    await fileStorage.remove(stored).catch(console.error);
    throw err;
  }
  await AuditLog.log({
    user: req.user._id, action: 'create', entity: 'lead', entityId: lead._id,
    description: `Uploaded document "${file.filename}" (${stored.size} bytes) to lead`,
    metadata: { filename: file.filename, size: stored.size }
  });
  await recordSuperadminEdit(req.user, lead, ['Uploaded a document']);
  res.status(201).json({ success: true, data: lead.documentation });
});

// @desc    Upload (or replace) the proposal PDF: a documentation file flagged isProposal, at most one per lead
// @route   POST /api/leads/:id/proposal/file   (multipart: file)
// @access  Private
exports.addProposalFile = asyncHandler(async (req, res, next) => {
  const lead = await loadLeadForDocumentation(req, next);
  if (!lead) return;
  const file = documentFiles.checkUpload(req.file);
  const old = lead.documentation.find((d) => d.isProposal && documentFiles.isFileEntry(d));
  const max = limits().maxPerRecord;
  if (documentFiles.fileCount(lead.documentation) - (old ? 1 : 0) >= max) {
    return next(new AppError(`A lead can have at most ${max} uploaded files. Remove one first.`, 400));
  }
  await documentFiles.assertCapacity(file.buffer.length);

  const { entry, stored } = await documentFiles.storeEntry({ file, title: 'Proposal', description: '', user: req.user });
  const oldEntries = old ? [old.toObject()] : [];
  try {
    if (old) old.deleteOne();
    lead.documentation.push({ ...entry, isProposal: true });
    lead.activities.push({
      type: 'proposal',
      description: old ? `Proposal PDF replaced: ${file.filename}` : `Proposal PDF added: ${file.filename}`,
      user: req.user._id
    });
    await lead.save();
  } catch (err) {
    await fileStorage.remove(stored).catch(console.error);
    throw err;
  }
  // The replaced file's bytes are kept for the grace period so a mistake can be recovered.
  if (oldEntries.length) await documentFiles.markEntriesDeleted(oldEntries);
  await AuditLog.log({
    user: req.user._id, action: 'create', entity: 'lead', entityId: lead._id,
    description: `${old ? 'Replaced' : 'Uploaded'} proposal PDF "${file.filename}" (${stored.size} bytes) on lead`,
    metadata: { filename: file.filename, size: stored.size }
  });
  await recordSuperadminEdit(req.user, lead, ['Uploaded a proposal PDF']);
  res.status(201).json({ success: true, data: lead.documentation });
});

// @desc    Download or view a documentation file
// @route   GET /api/leads/:id/documentation/:docId/file[?disposition=inline]
// @access  Private
exports.downloadDocumentationFile = asyncHandler(async (req, res, next) => {
  const lead = await loadLeadForDocumentation(req, next, 'view');
  if (!lead) return;
  await documentFiles.sendEntryFile(req, res, lead.documentation.id(req.params.docId));
});

// @desc    Update documentation entry
// @route   PUT /api/leads/:id/documentation/:docId
// @access  Private
exports.updateDocumentation = asyncHandler(async (req, res, next) => {
  const lead = await loadLeadForDocumentation(req, next);
  if (!lead) return;
  const entry = lead.documentation.id(req.params.docId);
  if (!entry) return next(new AppError('Documentation entry not found', 404));
  if (documentFiles.isFileEntry(entry) && req.body.driveLink !== undefined) {
    return next(new AppError('An uploaded file has no link. Only its title and description can be changed.', 400));
  }
  ['title', 'driveLink', 'description'].forEach((field) => {
    if (req.body[field] !== undefined) entry[field] = req.body[field];
  });
  await lead.save();
  await recordSuperadminEdit(req.user, lead, ['Edited a documentation entry']);
  res.status(200).json({ success: true, data: lead.documentation });
});

// @desc    Delete documentation entry
// @route   DELETE /api/leads/:id/documentation/:docId
// @access  Private
exports.deleteDocumentation = asyncHandler(async (req, res, next) => {
  const lead = await loadLeadForDocumentation(req, next);
  if (!lead) return;
  const entry = lead.documentation.id(req.params.docId);
  if (!entry) return next(new AppError('Documentation entry not found', 404));
  const removedFile = documentFiles.isFileEntry(entry) ? [entry] : [];
  const filename = entry.file?.filename;
  const size = entry.file?.size;
  entry.deleteOne();
  await lead.save();
  if (removedFile.length) {
    // The bytes are kept for the grace period so a mistaken removal can be recovered.
    await documentFiles.markEntriesDeleted(removedFile);
    await AuditLog.log({
      user: req.user._id, action: 'delete', entity: 'lead', entityId: lead._id,
      description: `Removed document "${filename}" (${size} bytes) from lead`,
      metadata: { filename, size }
    });
  }
  await recordSuperadminEdit(req.user, lead, ['Removed a documentation entry']);
  res.status(200).json({ success: true, data: lead.documentation });
});

// Builds and saves a new lead (stage New, score, first history entry, "Lead created" and first follow-up entries).
// Shared by the create route and the CSV import. Throws AppError when a value is not acceptable. Sends no email.
const createLeadRecord = async (body, actor, assignee) => {
  assertNotPast(body, null, ['expectedCloseDate', 'nextFollowUpDate']);

  if (body.entityType === 'company') stripPersonFields(body);

  // New leads always start at stage New. One save writes the lead, its score, the first history entry and the system entries.
  const lead = new Lead({ ...body, assignedTo: assignee._id, stage: 'new' });
  lead.$locals.stageChange = { by: actor._id };
  lead.calculateScore(await getUsdToInr());
  lead.activities.push({
    type: 'lead_created',
    description: 'Lead created',
    user: actor._id
  });
  lead.activities.push({
    type: 'follow_up',
    description: `Next follow-up set to ${lead.nextFollowUpDate}`,
    user: actor._id,
    metadata: { previous: null, next: lead.nextFollowUpDate }
  });
  await lead.save();
  return lead;
};

// @desc    Create lead
// @route   POST /api/leads
// @access  Private
exports.createLead = asyncHandler(async (req, res, next) => {
  // Any active team member can be chosen as the owner; the server checks it is a real, active person.
  const assignee = await loadAssignee(req.body.assignedTo);
  const lead = await createLeadRecord(req.body, req.user, assignee);

  // Notify the owner
  notifyAssigned(lead, assignee, req.user);

  // Warn, never block: other active leads with the same email, phone number or LinkedIn profile
  const possibleDuplicates = await findDuplicatesOf(lead);

  res.status(201).json({
    success: true,
    data: lead,
    possibleDuplicates
  });
});

// @desc    Update lead
// @route   PUT /api/leads/:id
// @access  Private
exports.updateLead = asyncHandler(async (req, res, next) => {
  let lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  // Owner or superadmin only. Until a lead has an owner, the one allowed change is assigning it.
  if (!lead.assignedTo && !isSuperadmin(req.user)) {
    const onlyAssigning = Object.keys(req.body).every((k) => k === 'assignedTo');
    if (!canAssignLead(req.user, lead) || !onlyAssigning) {
      return next(new AppError(editDeniedMessage(lead), 403));
    }
  } else {
    await assertCanEdit(req.user, lead);
  }

  if (lead.entityType === 'company') stripPersonFields(req.body);

  // A request may not clear or invalidate a required field. A legacy lead that already lacks a value can still be
  // saved as long as the request does not touch that field.
  const body = req.body;
  if ('assignedTo' in body && !body.assignedTo) {
    return next(new AppError('A lead must have an owner. Choose someone to assign it to.', 400));
  }
  if (('phone' in body || 'linkedinUrl' in body)) {
    const phone = 'phone' in body ? body.phone : lead.phone;
    const linkedin = 'linkedinUrl' in body ? body.linkedinUrl : lead.linkedinUrl;
    if (!phone && !linkedin) {
      return next(new AppError('Keep a phone number or a LinkedIn link on the lead', 400));
    }
  }
  assertNotPast(body, lead, ['expectedCloseDate', 'nextFollowUpDate']);

  const previousAssignee = lead.assignedTo?.toString();
  const assigneeChanged = !!body.assignedTo && body.assignedTo !== previousAssignee;
  const assignee = assigneeChanged ? await loadAssignee(body.assignedTo) : null;

  const { proposal: proposalChange, ...fields } = body;
  lead.set(fields);
  if (proposalChange) applyProposal(lead, proposalChange, req.user);
  lead.calculateScore(await getUsdToInr());

  if (assigneeChanged) {
    lead.activities.push({
      type: 'assignment',
      description: `Lead assigned to ${assignee.firstName} ${assignee.lastName}`.trim(),
      user: req.user._id
    });
  }
  await lead.save();

  if (assigneeChanged) {
    await AuditLog.log({
      user: req.user._id, action: 'assignment_change', entity: 'lead', entityId: lead._id,
      description: `Lead assigned to ${personName(assignee)}`,
      metadata: { from: previousAssignee || null, to: String(assignee._id) }
    });
    notifyAssigned(lead, assignee, req.user);
    if (previousAssignee) {
      const previous = await User.findById(previousAssignee).select('firstName lastName email isActive isServiceAccount');
      notifyTakenAway(lead, previous, personName(assignee), req.user);
    }
  } else {
    const changed = Object.keys(body).filter((k) => k !== 'assignedTo').map((k) => `Changed ${humanize(k)}`);
    await recordSuperadminEdit(req.user, lead, changed);
  }

  res.status(200).json({
    success: true,
    data: lead
  });
});

// @desc    Update lead stage (Won creates the client and keeps the lead)
// @route   PUT /api/leads/:id/stage
// @access  Private
exports.updateLeadStage = asyncHandler(async (req, res, next) => {
  const { stage, lostReasonCode, lostNote, proposal, nextFollowUpDate } = req.body;

  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  await assertCanEdit(req.user, lead);

  const previousStage = normalizeStage(lead.stage);

  // A Won lead is final: a repeat "Won" returns its client, anything else is refused with the way out.
  if (previousStage === 'won') {
    if (stage !== 'won') return next(new AppError(WON_EXPLANATION, 400));
    const result = await convertLeadToClientRecord(lead, req.user);
    return res.status(200).json({
      success: true,
      converted: true,
      message: 'Lead was already converted to a client',
      data: { client: result.client, leadDeleted: false }
    });
  }

  if (stage === 'won') {
    if (!userCanCreateClient(req.user)) {
      return next(new AppError(
        'Marking a lead Won creates its client, which needs the clients.create permission. Ask someone who can create clients, or a superadmin.',
        403
      ));
    }
    const result = await convertLeadToClientRecord(lead, req.user);
    if (!result.alreadyConverted) await recordSuperadminEdit(req.user, lead, ['Stage changed to Won']);
    return res.status(200).json({
      success: true,
      converted: true,
      message: result.alreadyConverted
        ? 'Lead was already converted to a client'
        : 'Lead converted to client successfully',
      data: { client: result.client, leadDeleted: false }
    });
  }

  if (stage === previousStage) {
    return next(new AppError(`The lead is already in ${stageLabel(stage)}`, 400));
  }

  const reopening = previousStage === 'lost' && isOpen(stage);
  if (reopening) {
    if (!nextFollowUpDate) {
      return next(new AppError('Set the next follow-up date to reopen this lead', 400));
    }
    assertNotPast({ nextFollowUpDate }, null, ['nextFollowUpDate']);
  }

  if (stage === 'proposal_sent') {
    // The proposal may arrive in this request (atomic) or already be saved on the lead
    try {
      applyProposal(lead, proposal || {}, req.user);
    } catch (err) {
      if (err.statusCode === 400 && /needs an amount/.test(err.message)) {
        return next(new AppError('Add the proposal amount and date to move this lead to Proposal Sent', 400));
      }
      throw err;
    }
  }

  const stageChange = { by: req.user._id };
  if (stage === 'lost') {
    lead.lostReasonCode = lostReasonCode;
    lead.lostNote = lostNote || undefined;
    lead.lostAt = new Date();
    stageChange.reasonCode = lostReasonCode;
    stageChange.note = lostNote || undefined;
  } else if (reopening) {
    lead.lostReasonCode = undefined;
    lead.lostNote = undefined;
    lead.lostAt = undefined;
  }

  lead.stage = stage;
  lead.$locals.stageChange = stageChange;

  lead.activities.push({
    type: 'status_change',
    description: `Stage changed from ${stageLabel(previousStage)} to ${stageLabel(stage)}`,
    user: req.user._id,
    metadata: {
      previousStage,
      newStage: stage,
      ...(stage === 'lost' ? { reasonCode: lostReasonCode, note: lostNote || undefined } : {})
    }
  });

  if (reopening) {
    lead.nextFollowUpDate = nextFollowUpDate;
    lead.activities.push({
      type: 'follow_up',
      description: `Next follow-up set to ${nextFollowUpDate}`,
      user: req.user._id,
      metadata: { nextFollowUpDate }
    });
  }

  lead.calculateScore(await getUsdToInr());
  await lead.save();
  await recordSuperadminEdit(req.user, lead, [`Stage changed from ${stageLabel(previousStage)} to ${stageLabel(stage)}`]);

  res.status(200).json({
    success: true,
    converted: false,
    data: lead
  });
});

// @desc    Add activity to lead
// @route   POST /api/leads/:id/activities
// @access  Private
exports.addActivity = asyncHandler(async (req, res, next) => {
  const { type, description, metadata, occurredAt, subject, link, nextFollowUpDate } = req.body;

  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  await assertCanEdit(req.user, lead);

  if (INTERACTION_TYPES.includes(type) && isOpen(lead.stage) && !nextFollowUpDate) {
    return next(new AppError(`Choose the next follow-up date when logging a ${type === 'whatsapp' ? 'WhatsApp message' : type}`, 400));
  }

  // The actor is always the signed-in user, never taken from the body
  lead.activities.push({
    type,
    description,
    user: req.user._id,
    metadata,
    occurredAt: occurredAt || new Date(),
    subject: subject || undefined,
    link: link || undefined
  });
  applyFollowUp(lead, nextFollowUpDate, req.user);

  await lead.save();
  await recordSuperadminEdit(req.user, lead, [`Logged a ${type}`]);

  res.status(200).json({
    success: true,
    data: lead
  });
});

// Only manual entries can be changed or removed; everything the server wrote stays as a record.
const loadManualActivity = async (req) => {
  const lead = await Lead.findById(req.params.id);
  if (!lead) throw new AppError('Lead not found', 404);
  await assertCanEdit(req.user, lead);
  const activity = lead.activities.id(req.params.activityId);
  if (!activity) throw new AppError('Activity not found', 404);
  if (!MANUAL_TYPES.includes(activity.type)) {
    throw new AppError('System entries (stage changes, assignments, proposals, follow-ups) cannot be edited or deleted', 400);
  }
  return { lead, activity };
};

// @desc    Edit a manual activity
// @route   PUT /api/leads/:id/activities/:activityId
// @access  Private
exports.updateActivity = asyncHandler(async (req, res) => {
  const { lead, activity } = await loadManualActivity(req);
  ['type', 'description', 'occurredAt', 'subject', 'link'].forEach((f) => {
    if (req.body[f] !== undefined) activity[f] = req.body[f] === '' ? undefined : req.body[f];
  });
  await lead.save();
  await recordSuperadminEdit(req.user, lead, ['Edited an activity']);
  res.status(200).json({ success: true, data: lead });
});

// @desc    Delete a manual activity
// @route   DELETE /api/leads/:id/activities/:activityId
// @access  Private
exports.deleteActivity = asyncHandler(async (req, res) => {
  const { lead, activity } = await loadManualActivity(req);
  activity.deleteOne();
  await lead.save();
  await recordSuperadminEdit(req.user, lead, ['Deleted an activity']);
  res.status(200).json({ success: true, data: lead });
});

// @desc    Reschedule the next follow-up (date only)
// @route   PUT /api/leads/:id/follow-up
// @access  Private
exports.setFollowUp = asyncHandler(async (req, res, next) => {
  const lead = await Lead.findById(req.params.id);
  if (!lead) return next(new AppError('Lead not found', 404));
  await assertCanEdit(req.user, lead);
  if (!isOpen(lead.stage)) {
    return next(new AppError('Won and Lost leads have no follow-up. Reopen the lead first.', 400));
  }
  if (applyFollowUp(lead, req.body.nextFollowUpDate, req.user)) {
    await lead.save();
    await recordSuperadminEdit(req.user, lead, ['Rescheduled the follow-up']);
  }
  res.status(200).json({ success: true, data: lead });
});

// @desc    Convert lead to client (manual endpoint — same operation as won-stage auto-convert)
// @route   POST /api/leads/:id/convert
// @access  Private
exports.convertToClient = asyncHandler(async (req, res, next) => {
  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  await assertCanEdit(req.user, lead);

  if (normalizeStage(lead.stage) !== 'won' && !lead.convertedToClient) {
    // Allow convert only when already won, or use stage endpoint to trigger won+convert
    return next(new AppError('Only won leads can be converted to clients. Change the stage to Won to convert automatically.', 400));
  }

  const result = await convertLeadToClientRecord(lead, req.user);
  if (!result.alreadyConverted) await recordSuperadminEdit(req.user, lead, ['Converted to a client']);

  res.status(result.alreadyConverted ? 200 : 201).json({
    success: true,
    converted: true,
    message: result.alreadyConverted
      ? 'Lead was already converted to a client'
      : 'Lead converted to client successfully',
    data: {
      client: result.client,
      leadDeleted: result.leadDeleted
    }
  });
});

// @desc    Delete lead (soft delete)
// @route   DELETE /api/leads/:id
// @access  Private/Admin
exports.deleteLead = asyncHandler(async (req, res, next) => {
  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  if (!canDeleteLead(req.user, lead)) {
    return next(new AppError(
      lead.assignedTo ? 'Only the lead owner (with delete permission) or a superadmin can delete this lead.' : 'This lead has no owner. Only a superadmin can delete it.',
      403
    ));
  }
  await AuditLog.log({
    user: req.user._id, action: 'delete', entity: 'lead', entityId: lead._id,
    description: `Deleted lead ${lead.company}`
  });

  if (req.user.role === 'superadmin') {
    await Lead.findByIdAndDelete(req.params.id);
    await documentFiles.markEntriesDeleted(lead.documentation || []);
  } else {
    lead.isActive = false;
    await lead.save();
  }

  res.status(200).json({
    success: true,
    message: 'Lead deleted successfully'
  });
});

// @desc    Get lead statistics
// @route   GET /api/leads/stats
// @access  Private
exports.getLeadStats = asyncHandler(async (req, res, next) => {
  const baseMatch = { isActive: true, ...buildScopeFilter(req.user, LEAD_OWNERSHIP_FIELDS) };

  const stats = await Lead.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: stageExpr('$stage'),
        count: { $sum: 1 },
        avgScore: { $avg: '$score' }
      }
    }
  ]);

  const sourceStats = await Lead.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: '$source',
        count: { $sum: 1 }
      }
    }
  ]);

  const monthlyStats = await Lead.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: {
          year: { $year: '$createdAt' },
          month: { $month: '$createdAt' }
        },
        count: { $sum: 1 },
        won: {
          $sum: { $cond: [{ $eq: ['$stage', 'won'] }, 1, 0] }
        }
      }
    },
    { $sort: { '_id.year': -1, '_id.month': -1 } },
    { $limit: 12 }
  ]);

  res.status(200).json({
    success: true,
    data: {
      byStage: stats,
      bySource: sourceStats,
      monthly: monthlyStats
    }
  });
});

// @desc    Assign a category to several leads (used to categorize legacy leads in bulk)
// @route   PATCH /api/leads/bulk-category
// @access  leads.edit
exports.bulkAssignCategory = asyncHandler(async (req, res) => {
  const { ids, category } = req.body;
  // Only leads the caller may edit are changed (own leads, unowned leads, or all for a superadmin); the rest are skipped.
  const active = { _id: { $in: ids }, isActive: true };
  const editable = isSuperadmin(req.user)
    ? active
    : { ...active, $or: [{ assignedTo: req.user._id }, { assignedTo: null }, { assignedTo: { $exists: false } }] };
  const [total, result] = await Promise.all([
    Lead.countDocuments(active),
    Lead.updateMany(editable, { $set: { category } })
  ]);
  res.status(200).json({ success: true, data: { matched: result.matchedCount, modified: result.modifiedCount, skipped: total - result.matchedCount } });
});

// @desc    How many leads carry each data-quality flag (for the filter bar above the list)
// @route   GET /api/leads/flag-counts?view=open|won|lost|all
// @access  leads.view
exports.getFlagCounts = asyncHandler(async (req, res) => {
  const view = ['open', 'won', 'lost', 'all'].includes(req.query.view) ? req.query.view : 'open';
  const base = { isActive: true };
  if (view === 'open') base.stage = stageQuery(OPEN_STAGES);
  else if (view !== 'all') base.stage = stageQuery(view);
  res.status(200).json({ success: true, data: await flagCounts(base) });
});

// @desc    Mark another lead as "not a duplicate" of this one
// @route   POST /api/leads/:id/duplicates/dismiss
// @access  Private
exports.dismissDuplicate = asyncHandler(async (req, res, next) => {
  const lead = await Lead.findById(req.params.id);
  if (!lead) return next(new AppError('Lead not found', 404));
  await assertCanEdit(req.user, lead);

  const other = await Lead.findById(req.body.otherLeadId).select('firstName lastName company entityType');
  if (!other || String(other._id) === String(lead._id)) return next(new AppError('The other lead was not found', 404));

  if (!lead.dismissedDuplicates.some((id) => String(id) === String(other._id))) {
    lead.dismissedDuplicates.push(other._id);
    lead.activities.push({
      type: 'duplicate_dismissed',
      description: `Marked ${other.fullName} as not a duplicate`,
      user: req.user._id,
      metadata: { otherLeadId: other._id }
    });
    await lead.save();
    await recordSuperadminEdit(req.user, lead, ['Marked a possible duplicate as not a duplicate']);
  }
  res.status(200).json({ success: true, data: lead });
});

// @desc    Import leads (rows already parsed from a CSV by the browser), up to 200 per request
// @route   POST /api/leads/import
// @access  leads.create
exports.importLeads = asyncHandler(async (req, res) => {
  const { defaults, rows } = req.body;
  const assignees = new Map();
  const assigneeFor = async (id) => {
    if (!assignees.has(id)) {
      assignees.set(id, await loadAssignee(id).catch(() => null));
    }
    return assignees.get(id);
  };
  const createdPerOwner = new Map();
  const results = [];

  // Rows are created one after another so a duplicate inside the file is noticed too. A bad row never stops the rest.
  for (let i = 0; i < rows.length; i += 1) {
    const { rowNumber, ...row } = rows[i];
    const entry = { row: Number.isInteger(rowNumber) ? rowNumber : i + 1 };
    // File defaults fill the gaps; a value in the row wins
    const merged = { ...defaults };
    Object.entries(row).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) merged[k] = v;
    });
    const { error, value } = schemas.createLead.validate(merged, { abortEarly: false, stripUnknown: true });
    if (error) {
      results.push({ ...entry, status: 'rejected', errors: error.details.map((d) => ({ field: d.path.join('.'), message: d.message.replace(/"/g, '') })) });
      continue;
    }
    try {
      const assignee = await assigneeFor(value.assignedTo);
      if (!assignee) throw new AppError('The owner must be an active team member', 400);
      const lead = await createLeadRecord(value, req.user, assignee);
      const possibleDuplicates = await findDuplicatesOf(lead);
      createdPerOwner.set(String(assignee._id), { assignee, count: (createdPerOwner.get(String(assignee._id))?.count || 0) + 1 });
      results.push({ ...entry, status: possibleDuplicates.length ? 'duplicate_warning' : 'created', id: lead._id, possibleDuplicates });
    } catch (err) {
      if (!(err instanceof AppError) && err.name !== 'ValidationError') throw err;
      results.push({ ...entry, status: 'rejected', errors: [{ field: '', message: err.message }] });
    }
  }

  // One summary email per owner instead of one per lead (nobody is told about their own import)
  createdPerOwner.forEach(({ assignee, count }) => {
    if (String(assignee._id) !== String(req.user._id)) notifyImported(assignee, count);
  });

  const created = results.filter((r) => r.status !== 'rejected').length;
  await AuditLog.log({
    user: req.user._id, action: 'import', entity: 'lead',
    description: `Imported ${created} of ${rows.length} leads`,
    metadata: { created, rejected: rows.length - created }
  });
  res.status(200).json({
    success: true,
    data: {
      results,
      summary: {
        total: rows.length,
        created,
        rejected: rows.length - created,
        withDuplicates: results.filter((r) => r.status === 'duplicate_warning').length
      }
    }
  });
});

// @desc    Emails sent to this lead through the CRM (broadcast history), newest first
// @route   GET /api/leads/:id/email-activity
// @access  leads.view
exports.getEmailActivity = asyncHandler(async (req, res, next) => {
  const lead = await Lead.findById(req.params.id).select('_id assignedTo');
  if (!lead) return next(new AppError('Lead not found', 404));
  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this lead', 403));
  }
  const { status, from, to, broadcast, page, limit } = req.query;
  res.status(200).json({ success: true, data: await emailActivity.listForContact({ kind: 'lead', id: lead._id, status, from, to, broadcast, page, limit }) });
});

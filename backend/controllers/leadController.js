const Lead = require('../models/Lead');
const Client = require('../models/Client');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery, escapeRegex } = require('../utils/helpers');
const { emailTemplates } = require('../utils/emailService');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');
const { categoryFilter } = require('../utils/leadCategories');
const emailActivity = require('../services/emailActivity');
const documentFiles = require('../services/documentFiles');
const fileStorage = require('../services/fileStorage');
const { limits } = require('../utils/documentLimits');
const AuditLog = require('../models/AuditLog');

const LEAD_OWNERSHIP_FIELDS = ['assignedTo'];

// A company lead is just the organisation: any person fields sent along are discarded.
const stripPersonFields = (body) => {
  delete body.firstName;
  delete body.lastName;
  delete body.jobTitle;
};

const userCanCreateClient = (user) =>
  user.role === 'superadmin' || (user.permissions || []).includes('clients.create');

/**
 * Convert a lead into a client, then delete the lead.
 * Idempotent via Client.convertedFromLead (unique sparse index).
 * Never deletes the lead unless a Client exists for it.
 */
const convertLeadToClientRecord = async (lead, user) => {
  // Already converted — clean up leftover lead if needed
  let existing = await Client.findOne({ convertedFromLead: lead._id });
  if (!existing && lead.convertedToClient) {
    existing = await Client.findById(lead.convertedToClient);
  }
  if (existing) {
    await Lead.findByIdAndDelete(lead._id);
    return { client: existing, alreadyConverted: true, leadDeleted: true };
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
        await Lead.findByIdAndDelete(lead._id);
        return { client: existing, alreadyConverted: true, leadDeleted: true };
      }
      // Unique companyName conflict with an unrelated client
      throw new AppError(
        'Could not convert lead to client: a client with this company name already exists. Please update the lead company name or link the existing client.',
        400
      );
    }
    throw err;
  }

  try {
    await Lead.findByIdAndDelete(lead._id);
  } catch (deleteErr) {
    // Client exists — retain lead with pointer so retries stay idempotent
    lead.stage = 'won';
    lead.wonDate = lead.wonDate || new Date();
    lead.convertedToClient = client._id;
    lead.activities.push({
      type: 'status_change',
      description: `Converted to client: ${client.companyName} (lead retained after delete failure)`,
      user: user._id
    });
    await lead.save();
    return { client, alreadyConverted: false, leadDeleted: false };
  }

  return { client, alreadyConverted: false, leadDeleted: true };
};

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

  if (req.query.stage) filter.stage = req.query.stage;
  if (req.query.source) filter.source = req.query.source;
  if (req.query.priority) filter.priority = req.query.priority;
  if (req.query.assignedTo) filter.assignedTo = req.query.assignedTo;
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

  const sort = buildSort(req.query.sort, req.query.order);

  const [leads, total] = await Promise.all([
    Lead.find(filter)
      .populate('assignedTo', 'firstName lastName email avatar')
      .populate('servicesInterested', 'name code')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    Lead.countDocuments(filter)
  ]);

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

  res.status(200).json({
    success: true,
    data: lead
  });
});

// Documentation entries live on the lead document, so every lookup is scoped to the lead in the URL.
const loadLeadForDocumentation = async (req, next, verb = 'modify') => {
  const lead = await Lead.findById(req.params.id);
  if (!lead) {
    next(new AppError('Lead not found', 404));
    return null;
  }
  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    next(new AppError(`Not authorized to ${verb} this lead`, 403));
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
  res.status(200).json({ success: true, data: lead.documentation });
});

// @desc    Create lead
// @route   POST /api/leads
// @access  Private
exports.createLead = asyncHandler(async (req, res, next) => {
  // Non-admins can only create leads assigned to themselves
  if (!isAdmin(req.user)) {
    req.body.assignedTo = req.user._id;
  }

  if (req.body.entityType === 'company') stripPersonFields(req.body);
  // The form sends '' when nobody is chosen; an empty string can't be cast to an ObjectId
  if (!req.body.assignedTo) delete req.body.assignedTo;

  const lead = await Lead.create(req.body);

  // Calculate initial score
  lead.calculateScore();
  await lead.save();

  // Add activity
  lead.activities.push({
    type: 'note',
    description: 'Lead created',
    user: req.user._id
  });
  await lead.save();

  // Notify assigned user
  if (lead.assignedTo) {
    const populatedLead = await Lead.findById(lead._id).populate('assignedTo');
    if (populatedLead.assignedTo) {
      emailTemplates.leadAssigned(populatedLead, populatedLead.assignedTo).catch(console.error);
    }
  }

  res.status(201).json({
    success: true,
    data: lead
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

  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this lead', 403));
  }

  // Non-admins cannot reassign leads away from themselves
  if (!isAdmin(req.user) && req.body.assignedTo &&
      req.body.assignedTo.toString() !== req.user._id.toString()) {
    return next(new AppError('Not authorized to reassign this lead', 403));
  }

  if (lead.entityType === 'company') stripPersonFields(req.body);
  if (req.body.assignedTo === '') req.body.assignedTo = null;

  const previousAssignee = lead.assignedTo?.toString();

  lead = await Lead.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  });

  // Recalculate score
  lead.calculateScore();
  await lead.save();

  // Notify if assignee changed
  if (req.body.assignedTo && req.body.assignedTo !== previousAssignee) {
    const populatedLead = await Lead.findById(lead._id).populate('assignedTo');
    if (populatedLead.assignedTo) {
      emailTemplates.leadAssigned(populatedLead, populatedLead.assignedTo).catch(console.error);
    }

    lead.activities.push({
      type: 'assignment',
      description: `Lead assigned to ${populatedLead.assignedTo.fullName}`,
      user: req.user._id
    });
    await lead.save();
  }

  res.status(200).json({
    success: true,
    data: lead
  });
});

// @desc    Update lead stage (auto-converts to client when stage is won)
// @route   PUT /api/leads/:id/stage
// @access  Private
exports.updateLeadStage = asyncHandler(async (req, res, next) => {
  const { stage, lostReason } = req.body;

  let lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this lead', 403));
  }

  // Won → automatic lead-to-client conversion (backend owns the full operation)
  if (stage === 'won') {
    if (!userCanCreateClient(req.user)) {
      return next(new AppError('You do not have permission to convert leads to clients', 403));
    }

    const result = await convertLeadToClientRecord(lead, req.user);

    return res.status(200).json({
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
  }

  const previousStage = lead.stage;
  lead.stage = stage;

  if (stage === 'lost') {
    lead.lostReason = lostReason;
  }

  // Add stage to history
  lead.stageHistory.push({
    stage,
    changedAt: new Date(),
    changedBy: req.user._id
  });

  // Add activity
  lead.activities.push({
    type: 'status_change',
    description: `Stage changed from ${previousStage} to ${stage}`,
    user: req.user._id,
    metadata: { previousStage, newStage: stage }
  });

  await lead.save();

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
  const { type, description, metadata } = req.body;

  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this lead', 403));
  }

  lead.activities.push({
    type,
    description,
    user: req.user._id,
    metadata
  });

  await lead.save();

  res.status(200).json({
    success: true,
    data: lead
  });
});

// @desc    Convert lead to client (manual endpoint — same operation as won-stage auto-convert)
// @route   POST /api/leads/:id/convert
// @access  Private
exports.convertToClient = asyncHandler(async (req, res, next) => {
  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    return next(new AppError('Lead not found', 404));
  }

  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to convert this lead', 403));
  }

  if (lead.stage !== 'won' && !lead.convertedToClient) {
    // Allow convert only when already won, or use stage endpoint to trigger won+convert
    return next(new AppError('Only won leads can be converted to clients. Change the stage to Won to convert automatically.', 400));
  }

  const result = await convertLeadToClientRecord(lead, req.user);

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

  if (!canAccessRecord(req.user, lead, LEAD_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to delete this lead', 403));
  }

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
        _id: '$stage',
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
  const result = await Lead.updateMany({ _id: { $in: ids }, isActive: true }, { $set: { category } });
  res.status(200).json({ success: true, data: { matched: result.matchedCount, modified: result.modifiedCount } });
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

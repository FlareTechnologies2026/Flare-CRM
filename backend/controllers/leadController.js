const Lead = require('../models/Lead');
const Client = require('../models/Client');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery } = require('../utils/helpers');
const { emailTemplates } = require('../utils/emailService');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');

const LEAD_OWNERSHIP_FIELDS = ['assignedTo'];

// @desc    Get all leads
// @route   GET /api/leads
// @access  Private
exports.getLeads = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  // Build filter — non-admins only see leads assigned to them
  const filter = { isActive: true, ...buildScopeFilter(req.user, LEAD_OWNERSHIP_FIELDS) };

  if (req.query.stage) filter.stage = req.query.stage;
  if (req.query.source) filter.source = req.query.source;
  if (req.query.priority) filter.priority = req.query.priority;
  if (req.query.assignedTo) filter.assignedTo = req.query.assignedTo;
  if (req.query.servicesInterested) {
    filter.servicesInterested = { $in: req.query.servicesInterested.split(',') };
  }

  // Search
  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, [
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

// @desc    Create lead
// @route   POST /api/leads
// @access  Private
exports.createLead = asyncHandler(async (req, res, next) => {
  // Non-admins can only create leads assigned to themselves
  if (!isAdmin(req.user)) {
    req.body.assignedTo = req.user._id;
  }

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

// @desc    Update lead stage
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

  const previousStage = lead.stage;
  lead.stage = stage;

  if (stage === 'lost') {
    lead.lostReason = lostReason;
  }

  if (stage === 'won') {
    lead.wonDate = new Date();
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

// @desc    Convert lead to client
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

  if (lead.stage !== 'won') {
    return next(new AppError('Only won leads can be converted to clients', 400));
  }

  if (lead.convertedToClient) {
    return next(new AppError('Lead is already converted to a client', 400));
  }

  // Create client from lead data
  const client = await Client.create({
    companyName: lead.company,
    industry: lead.industry,
    companySize: lead.companySize,
    website: lead.website,
    contacts: [{
      firstName: lead.firstName,
      lastName: lead.lastName,
      email: lead.email,
      phone: lead.phone,
      jobTitle: lead.jobTitle,
      isPrimary: true
    }],
    source: 'lead_conversion',
    convertedFromLead: lead._id,
    accountManager: lead.assignedTo,
    allocatedBudget: lead.estimatedBudget?.max ?? null,
    notes: lead.notes,
    tags: lead.tags
  });

  // Update lead
  lead.convertedToClient = client._id;
  lead.activities.push({
    type: 'status_change',
    description: `Converted to client: ${client.companyName}`,
    user: req.user._id
  });
  await lead.save();

  res.status(201).json({
    success: true,
    data: {
      lead,
      client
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

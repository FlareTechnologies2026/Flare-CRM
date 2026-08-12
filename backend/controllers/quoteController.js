const Quote = require('../models/Quote');
const Lead = require('../models/Lead');
const Client = require('../models/Client');
const Project = require('../models/Project');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery, generateCode } = require('../utils/helpers');
const { generateQuotePDF } = require('../utils/pdfGenerator');
const { emailTemplates } = require('../utils/emailService');
const { buildScopeFilter, canAccessRecord } = require('../utils/scope');

const QUOTE_OWNERSHIP_FIELDS = ['createdBy', 'assignedTo'];

// @desc    Get all quotes
// @route   GET /api/quotes
// @access  Private
exports.getQuotes = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const filter = { isActive: true, ...buildScopeFilter(req.user, QUOTE_OWNERSHIP_FIELDS) };

  if (req.query.status) filter.status = req.query.status;
  if (req.query.client) filter.client = req.query.client;
  if (req.query.lead) filter.lead = req.query.lead;
  if (req.query.createdBy) filter.createdBy = req.query.createdBy;

  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, ['quoteNumber', 'title', 'description']);
    Object.assign(filter, searchQuery);
  }

  // Date filters
  if (req.query.validFrom) {
    filter.validUntil = { $gte: new Date(req.query.validFrom) };
  }

  const sort = buildSort(req.query.sort, req.query.order);

  const [quotes, total] = await Promise.all([
    Quote.find(filter)
      .populate('client', 'companyName')
      .populate('lead', 'firstName lastName company')
      .populate('createdBy', 'firstName lastName')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    Quote.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(quotes, total, page, limit)
  });
});

// @desc    Get single quote
// @route   GET /api/quotes/:id
// @access  Private
exports.getQuote = asyncHandler(async (req, res, next) => {
  const quote = await Quote.findById(req.params.id)
    .populate('client', 'companyName contacts address')
    .populate('lead', 'firstName lastName email company')
    .populate('lineItems.service', 'name code')
    .populate('createdBy', 'firstName lastName email')
    .populate('assignedTo', 'firstName lastName email')
    .populate('convertedToProject', 'name code status')
    .populate('versions.createdBy', 'firstName lastName');

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this quote', 403));
  }

  res.status(200).json({
    success: true,
    data: quote
  });
});

// @desc    Create quote
// @route   POST /api/quotes
// @access  Private
exports.createQuote = asyncHandler(async (req, res, next) => {
  // Generate quote number
  const quoteNumber = await Quote.generateQuoteNumber();

  const quote = await Quote.create({
    ...req.body,
    quoteNumber,
    createdBy: req.user._id
  });

  res.status(201).json({
    success: true,
    data: quote
  });
});

// @desc    Update quote
// @route   PUT /api/quotes/:id
// @access  Private
exports.updateQuote = asyncHandler(async (req, res, next) => {
  let quote = await Quote.findById(req.params.id);

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this quote', 403));
  }

  // Don't allow updating accepted/rejected quotes
  if (['accepted', 'rejected'].includes(quote.status)) {
    return next(new AppError('Cannot update accepted or rejected quotes', 400));
  }

  quote = await Quote.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  });

  res.status(200).json({
    success: true,
    data: quote
  });
});

// @desc    Create new version
// @route   POST /api/quotes/:id/version
// @access  Private
exports.createVersion = asyncHandler(async (req, res, next) => {
  const quote = await Quote.findById(req.params.id);

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this quote', 403));
  }

  quote.createVersion(req.user._id, req.body.changes);

  // Update with new data if provided
  if (req.body.lineItems) {
    quote.lineItems = req.body.lineItems;
  }

  await quote.save();

  res.status(200).json({
    success: true,
    data: quote
  });
});

// @desc    Send quote
// @route   POST /api/quotes/:id/send
// @access  Private
exports.sendQuote = asyncHandler(async (req, res, next) => {
  const quote = await Quote.findById(req.params.id)
    .populate('client', 'companyName contacts');

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to send this quote', 403));
  }

  if (!quote.client) {
    return next(new AppError('Quote must have a client to send', 400));
  }

  // Generate PDF
  const { filePath, fileName } = await generateQuotePDF(quote, quote.client);
  quote.pdfPath = filePath;

  // Update status
  quote.status = 'sent';
  quote.sentAt = new Date();
  quote.statusHistory.push({
    status: 'sent',
    changedAt: new Date(),
    changedBy: req.user._id
  });

  await quote.save();

  // Send email (optional subject/message; PDF attached)
  await emailTemplates.quoteSent(quote, quote.client, {
    subject: req.body.subject,
    message: req.body.message,
    attachmentPath: filePath,
    attachmentName: fileName
  });

  res.status(200).json({
    success: true,
    data: quote,
    message: 'Quote sent successfully'
  });
});

// @desc    Update quote status
// @route   PUT /api/quotes/:id/status
// @access  Private
exports.updateStatus = asyncHandler(async (req, res, next) => {
  const { status, rejectionReason } = req.body;

  const quote = await Quote.findById(req.params.id);

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this quote', 403));
  }

  quote.status = status;

  if (status === 'accepted') {
    quote.acceptedAt = new Date();
  } else if (status === 'rejected') {
    quote.rejectedAt = new Date();
    quote.rejectionReason = rejectionReason;
  }

  quote.statusHistory.push({
    status,
    changedAt: new Date(),
    changedBy: req.user._id
  });

  await quote.save();

  res.status(200).json({
    success: true,
    data: quote
  });
});

// @desc    Convert quote to project
// @route   POST /api/quotes/:id/convert-to-project
// @access  Private
exports.convertToProject = asyncHandler(async (req, res, next) => {
  const quote = await Quote.findById(req.params.id)
    .populate('lineItems.service');

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to convert this quote', 403));
  }

  if (quote.status !== 'accepted') {
    return next(new AppError('Only accepted quotes can be converted to projects', 400));
  }

  if (quote.convertedToProject) {
    return next(new AppError('Quote is already converted to a project', 400));
  }

  // Get the primary service from line items
  const primaryService = quote.lineItems[0]?.service;

  // Generate project code
  const projectCode = generateCode('PRJ', 6);

  // Create project
  const project = await Project.create({
    name: req.body.name || quote.title,
    code: projectCode,
    description: quote.description,
    service: primaryService?._id || req.body.service,
    client: quote.client,
    quote: quote._id,
    startDate: req.body.startDate || quote.estimatedStartDate || new Date(),
    estimatedEndDate: req.body.estimatedEndDate || new Date(Date.now() + (quote.estimatedDuration?.value || 30) * 24 * 60 * 60 * 1000),
    budget: {
      estimated: quote.totalAmount,
      currency: quote.currency
    },
    projectManager: req.body.projectManager,
    status: 'planning'
  });

  // Update quote
  quote.convertedToProject = project._id;
  quote.convertedAt = new Date();
  await quote.save();

  // Lead already has a client on this quote — remove the lead so it doesn't linger as won
  if (quote.lead) {
    const leadDoc = await Lead.findById(quote.lead);
    if (leadDoc) {
      if (quote.client) {
        await Client.updateOne(
          {
            _id: quote.client,
            $or: [
              { convertedFromLead: null },
              { convertedFromLead: { $exists: false } }
            ]
          },
          { $set: { convertedFromLead: leadDoc._id } }
        );
        await Lead.findByIdAndDelete(leadDoc._id);
      } else {
        await Lead.findByIdAndUpdate(leadDoc._id, {
          stage: 'won',
          wonDate: new Date()
        });
      }
    }
  }

  res.status(201).json({
    success: true,
    data: {
      quote,
      project
    }
  });
});

// @desc    Generate PDF
// @route   GET /api/quotes/:id/pdf
// @access  Private
exports.generatePDF = asyncHandler(async (req, res, next) => {
  const quote = await Quote.findById(req.params.id)
    .populate('client', 'companyName contacts address');

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this quote', 403));
  }

  const { filePath, fileName } = await generateQuotePDF(quote, quote.client);
  quote.pdfPath = filePath;
  await quote.save();

  res.download(filePath, fileName);
});

// @desc    Track quote view
// @route   POST /api/quotes/:id/view
// @access  Public
exports.trackView = asyncHandler(async (req, res, next) => {
  const quote = await Quote.findById(req.params.id);

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  quote.viewCount += 1;
  if (!quote.viewedAt) {
    quote.viewedAt = new Date();
    if (quote.status === 'sent') {
      quote.status = 'viewed';
    }
  }

  await quote.save();

  res.status(200).json({
    success: true,
    data: quote
  });
});

// @desc    Delete quote (soft delete)
// @route   DELETE /api/quotes/:id
// @access  Private/Admin
exports.deleteQuote = asyncHandler(async (req, res, next) => {
  const quote = await Quote.findById(req.params.id);

  if (!quote) {
    return next(new AppError('Quote not found', 404));
  }

  if (!canAccessRecord(req.user, quote, QUOTE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to delete this quote', 403));
  }

  if (req.user.role === 'superadmin') {
    await Quote.findByIdAndDelete(req.params.id);
  } else {
    if (quote.convertedToProject) {
      return next(new AppError('Cannot delete quote that has been converted to a project', 400));
    }
    quote.isActive = false;
    await quote.save();
  }

  res.status(200).json({
    success: true,
    message: 'Quote deleted successfully'
  });
});

// @desc    Get quote statistics
// @route   GET /api/quotes/stats
// @access  Private
exports.getQuoteStats = asyncHandler(async (req, res, next) => {
  const baseMatch = { isActive: true, ...buildScopeFilter(req.user, QUOTE_OWNERSHIP_FIELDS) };

  const stats = await Quote.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalValue: { $sum: '$totalAmount' }
      }
    }
  ]);

  const conversionRate = await Quote.aggregate([
    { $match: { ...baseMatch, status: { $in: ['accepted', 'rejected'] } } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        accepted: { $sum: { $cond: [{ $eq: ['$status', 'accepted'] }, 1, 0] } }
      }
    },
    {
      $project: {
        rate: { $multiply: [{ $divide: ['$accepted', '$total'] }, 100] }
      }
    }
  ]);

  const monthlyStats = await Quote.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: {
          year: { $year: '$createdAt' },
          month: { $month: '$createdAt' }
        },
        count: { $sum: 1 },
        totalValue: { $sum: '$totalAmount' },
        accepted: { $sum: { $cond: [{ $eq: ['$status', 'accepted'] }, 1, 0] } }
      }
    },
    { $sort: { '_id.year': -1, '_id.month': -1 } },
    { $limit: 12 }
  ]);

  res.status(200).json({
    success: true,
    data: {
      byStatus: stats,
      conversionRate: conversionRate[0]?.rate || 0,
      monthly: monthlyStats
    }
  });
});

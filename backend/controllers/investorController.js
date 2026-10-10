const Investor = require('../models/Investor');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery, escapeRegex } = require('../utils/helpers');
const { isAdmin } = require('../utils/scope');
const emailActivity = require('../services/emailActivity');

// A company investor is just the firm: any person fields sent along are discarded.
const stripPersonFields = (body) => {
  delete body.firstName;
  delete body.lastName;
  delete body.jobTitle;
};

const SORTABLE = ['createdAt', 'updatedAt', 'company', 'lastName', 'status'];

// @route   GET /api/investors
// Investors use the leads.* permissions (they live in the same "Leads and Investors" section).
exports.getInvestors = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = Math.min(parseInt(req.query.limit) || 10, 100);
  const skip = (page - 1) * limit;

  const filter = { isActive: true };
  // Records without an entityType are individuals.
  if (req.query.entityType === 'company') filter.entityType = 'company';
  else if (req.query.entityType === 'individual') filter.entityType = { $ne: 'company' };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.investorType) filter.investorType = req.query.investorType;
  if (req.query.assignedTo) filter.assignedTo = req.query.assignedTo;
  if (req.query.search) {
    Object.assign(filter, buildSearchQuery(escapeRegex(req.query.search), ['firstName', 'lastName', 'email', 'company', 'phone']));
  }

  const sortField = SORTABLE.includes(req.query.sort) ? req.query.sort : 'createdAt';
  const [investors, total] = await Promise.all([
    Investor.find(filter)
      .populate('assignedTo', 'firstName lastName email avatar')
      .sort(buildSort(sortField, req.query.order))
      .skip(skip)
      .limit(limit),
    Investor.countDocuments(filter)
  ]);

  res.status(200).json({ success: true, ...paginationResponse(investors, total, page, limit) });
});

// @route   GET /api/investors/:id
exports.getInvestor = asyncHandler(async (req, res, next) => {
  const investor = await Investor.findById(req.params.id)
    .populate('assignedTo', 'firstName lastName email avatar phone')
    .populate('activities.user', 'firstName lastName avatar');
  if (!investor) return next(new AppError('Investor not found', 404));
  res.status(200).json({ success: true, data: investor });
});

// @route   POST /api/investors
exports.createInvestor = asyncHandler(async (req, res) => {
  if (!isAdmin(req.user)) req.body.assignedTo = req.user._id;
  if (req.body.entityType === 'company') stripPersonFields(req.body);
  const investor = await Investor.create({
    ...req.body,
    assignedTo: req.body.assignedTo || undefined,
    createdBy: req.user._id,
    activities: [{ type: 'note', description: 'Investor created', user: req.user._id }]
  });
  res.status(201).json({ success: true, data: investor });
});

// @route   PUT /api/investors/:id
exports.updateInvestor = asyncHandler(async (req, res, next) => {
  const existing = await Investor.findById(req.params.id);
  if (!existing) return next(new AppError('Investor not found', 404));
  if (!isAdmin(req.user) && req.body.assignedTo && String(req.body.assignedTo) !== String(req.user._id)) {
    return next(new AppError('Not authorized to reassign this investor', 403));
  }
  if (existing.entityType === 'company') stripPersonFields(req.body);
  if (req.body.assignedTo === '') req.body.assignedTo = null;

  const investor = await Investor.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true })
    .populate('assignedTo', 'firstName lastName email avatar');
  res.status(200).json({ success: true, data: investor });
});

// @route   POST /api/investors/:id/activities
exports.addActivity = asyncHandler(async (req, res, next) => {
  const { type, description } = req.body;
  if (!['note', 'call', 'email', 'meeting'].includes(type) || !String(description || '').trim()) {
    return next(new AppError('A valid activity type and description are required', 400));
  }
  const investor = await Investor.findById(req.params.id);
  if (!investor) return next(new AppError('Investor not found', 404));
  investor.activities.push({ type, description: String(description).trim().slice(0, 2000), user: req.user._id });
  await investor.save();
  res.status(201).json({ success: true, data: investor });
});

// @desc    Delete investor (superadmin: permanent; others: archived, like leads)
// @route   DELETE /api/investors/:id
exports.deleteInvestor = asyncHandler(async (req, res, next) => {
  const investor = await Investor.findById(req.params.id);
  if (!investor) return next(new AppError('Investor not found', 404));
  if (req.user.role === 'superadmin') {
    await Investor.findByIdAndDelete(req.params.id);
  } else {
    investor.isActive = false;
    await investor.save();
  }
  res.status(200).json({ success: true, message: 'Investor deleted successfully' });
});

// @desc    Emails sent to this investor through the CRM (broadcast history), newest first
// @route   GET /api/investors/:id/email-activity
exports.getEmailActivity = asyncHandler(async (req, res, next) => {
  const investor = await Investor.findById(req.params.id).select('_id');
  if (!investor) return next(new AppError('Investor not found', 404));
  const { status, from, to, broadcast, page, limit } = req.query;
  res.status(200).json({ success: true, data: await emailActivity.listForContact({ kind: 'investor', id: investor._id, status, from, to, broadcast, page, limit }) });
});

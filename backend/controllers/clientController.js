const Client = require('../models/Client');
const Quote = require('../models/Quote');
const Invoice = require('../models/Invoice');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery } = require('../utils/helpers');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');

const CLIENT_OWNERSHIP_FIELDS = ['accountManager'];

// @desc    Get all clients
// @route   GET /api/clients
// @access  Private
exports.getClients = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const filter = { isActive: true, ...buildScopeFilter(req.user, CLIENT_OWNERSHIP_FIELDS) };

  if (req.query.status) filter.status = req.query.status;
  if (req.query.tier) filter.tier = req.query.tier;
  if (req.query.accountManager) filter.accountManager = req.query.accountManager;
  if (req.query.industry) filter.industry = req.query.industry;

  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, [
      'companyName', 'contacts.email', 'contacts.firstName', 'contacts.lastName'
    ]);
    Object.assign(filter, searchQuery);
  }

  const sort = buildSort(req.query.sort, req.query.order);

  const [clients, total] = await Promise.all([
    Client.find(filter)
      .populate('accountManager', 'firstName lastName email avatar')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    Client.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(clients, total, page, limit)
  });
});

// @desc    Get single client
// @route   GET /api/clients/:id
// @access  Private
exports.getClient = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id)
    .populate('accountManager', 'firstName lastName email avatar phone')
    .populate('convertedFromLead', 'firstName lastName email company')
    .populate('serviceSubscriptions.service', 'name code')
    .populate('contracts.services', 'name code')
    .populate('communicationLog.user', 'firstName lastName avatar')
    .populate('documents.uploadedBy', 'firstName lastName');

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this client', 403));
  }

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Get client budget summary (allocated vs committed)
// @route   GET /api/clients/:id/budget-summary
// @access  Private
exports.getBudgetSummary = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);
  if (!client) return next(new AppError('Client not found', 404));

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this client', 403));
  }

  const [acceptedQuotes, invoices] = await Promise.all([
    Quote.find({ client: client._id, status: 'accepted' }),
    Invoice.find({ client: client._id })
  ]);

  const committed =
    acceptedQuotes.reduce((sum, q) => sum + (q.totalAmount || 0), 0) +
    invoices.reduce((sum, i) => sum + (i.totalAmount || 0), 0);

  res.status(200).json({
    success: true,
    data: {
      allocatedBudget: client.allocatedBudget,
      committed,
      remaining: client.allocatedBudget != null ? client.allocatedBudget - committed : null
    }
  });
});

// @desc    Create client
// @route   POST /api/clients
// @access  Private
exports.createClient = asyncHandler(async (req, res, next) => {
  // Non-admins can only create clients managed by themselves
  if (!isAdmin(req.user)) {
    req.body.accountManager = req.user._id;
  }

  const client = await Client.create(req.body);

  res.status(201).json({
    success: true,
    data: client
  });
});

// @desc    Update client
// @route   PUT /api/clients/:id
// @access  Private
exports.updateClient = asyncHandler(async (req, res, next) => {
  let client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this client', 403));
  }

  // Non-admins cannot reassign account manager away from themselves
  if (!isAdmin(req.user) && req.body.accountManager &&
      req.body.accountManager.toString() !== req.user._id.toString()) {
    return next(new AppError('Not authorized to reassign this client', 403));
  }

  client = await Client.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  });

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Add contact to client
// @route   POST /api/clients/:id/contacts
// @access  Private
exports.addContact = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this client', 403));
  }

  // If this is primary, unset other primary contacts
  if (req.body.isPrimary) {
    client.contacts.forEach(c => c.isPrimary = false);
  }

  client.contacts.push(req.body);
  await client.save();

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Update contact
// @route   PUT /api/clients/:id/contacts/:contactId
// @access  Private
exports.updateContact = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this client', 403));
  }

  const contact = client.contacts.id(req.params.contactId);
  if (!contact) {
    return next(new AppError('Contact not found', 404));
  }

  // If setting as primary, unset others
  if (req.body.isPrimary) {
    client.contacts.forEach(c => c.isPrimary = false);
  }

  Object.assign(contact, req.body);
  await client.save();

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Delete contact
// @route   DELETE /api/clients/:id/contacts/:contactId
// @access  Private
exports.deleteContact = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this client', 403));
  }

  const contact = client.contacts.id(req.params.contactId);
  if (!contact) {
    return next(new AppError('Contact not found', 404));
  }

  contact.deleteOne();
  await client.save();

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Add communication log
// @route   POST /api/clients/:id/communications
// @access  Private
exports.addCommunication = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this client', 403));
  }

  client.communicationLog.push({
    ...req.body,
    user: req.user._id
  });
  await client.save();

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Add contract
// @route   POST /api/clients/:id/contracts
// @access  Private
exports.addContract = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this client', 403));
  }

  client.contracts.push(req.body);
  await client.save();

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Update contract
// @route   PUT /api/clients/:id/contracts/:contractId
// @access  Private
exports.updateContract = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this client', 403));
  }

  const contract = client.contracts.id(req.params.contractId);
  if (!contract) {
    return next(new AppError('Contract not found', 404));
  }

  Object.assign(contract, req.body);
  await client.save();

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Add service subscription
// @route   POST /api/clients/:id/subscriptions
// @access  Private
exports.addSubscription = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to modify this client', 403));
  }

  client.serviceSubscriptions.push(req.body);
  await client.save();

  res.status(200).json({
    success: true,
    data: client
  });
});

// @desc    Delete client (soft delete)
// @route   DELETE /api/clients/:id
// @access  Private/Admin
exports.deleteClient = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);

  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to delete this client', 403));
  }

  if (req.user.role === 'superadmin') {
    await Client.findByIdAndDelete(req.params.id);
  } else {
    client.isActive = false;
    client.status = 'churned';
    await client.save();
  }

  res.status(200).json({
    success: true,
    message: 'Client deleted successfully'
  });
});

// @desc    Get client statistics
// @route   GET /api/clients/stats
// @access  Private
exports.getClientStats = asyncHandler(async (req, res, next) => {
  const baseMatch = { isActive: true, ...buildScopeFilter(req.user, CLIENT_OWNERSHIP_FIELDS) };

  const stats = await Client.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalRevenue: { $sum: '$totalRevenue' }
      }
    }
  ]);

  const tierStats = await Client.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: '$tier',
        count: { $sum: 1 },
        totalRevenue: { $sum: '$totalRevenue' }
      }
    }
  ]);

  const industryStats = await Client.aggregate([
    { $match: { ...baseMatch, industry: { $ne: null } } },
    {
      $group: {
        _id: '$industry',
        count: { $sum: 1 }
      }
    },
    { $sort: { count: -1 } },
    { $limit: 10 }
  ]);

  res.status(200).json({
    success: true,
    data: {
      byStatus: stats,
      byTier: tierStats,
      byIndustry: industryStats
    }
  });
});

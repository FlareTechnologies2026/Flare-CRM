const Client = require('../models/Client');
const Quote = require('../models/Quote');
const Invoice = require('../models/Invoice');
const { BILLING_ENABLED } = require('../utils/featureFlags');
const CredentialFolder = require('../models/CredentialFolder');
const Credential = require('../models/Credential');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery } = require('../utils/helpers');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');
const documentFiles = require('../services/documentFiles');
const AuditLog = require('../models/AuditLog');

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

  // Committed spend comes from accepted quotes and invoices; with billing disconnected there is none.
  const [acceptedQuotes, invoices] = BILLING_ENABLED
    ? await Promise.all([
        Quote.find({ client: client._id, status: 'accepted' }),
        Invoice.find({ client: client._id })
      ])
    : [[], []];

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

// Documentation entries live on the client document, so every lookup is scoped to
// the client in the URL: an entry id from another client can never match.
const loadClientForDocumentation = async (req, next, verb = 'modify') => {
  const client = await Client.findById(req.params.id);
  if (!client) {
    next(new AppError('Client not found', 404));
    return null;
  }
  if (!canAccessRecord(req.user, client, CLIENT_OWNERSHIP_FIELDS)) {
    next(new AppError(`Not authorized to ${verb} this client`, 403));
    return null;
  }
  return client;
};

// @desc    Add documentation entry to client
// @route   POST /api/clients/:id/documentation
// @access  Private
exports.addDocumentation = asyncHandler(async (req, res, next) => {
  const client = await loadClientForDocumentation(req, next);
  if (!client) return;

  client.documentation.push({
    title: req.body.title,
    driveLink: req.body.driveLink,
    description: req.body.description || ''
  });
  await client.save();

  res.status(201).json({ success: true, data: client.documentation });
});

// @desc    Download or view a documentation file
// @route   GET /api/clients/:id/documentation/:docId/file[?disposition=inline]
// @access  Private
exports.downloadDocumentationFile = asyncHandler(async (req, res, next) => {
  const client = await loadClientForDocumentation(req, next, 'view');
  if (!client) return;
  await documentFiles.sendEntryFile(req, res, client.documentation.id(req.params.docId));
});

// @desc    Update documentation entry
// @route   PUT /api/clients/:id/documentation/:docId
// @access  Private
exports.updateDocumentation = asyncHandler(async (req, res, next) => {
  const client = await loadClientForDocumentation(req, next);
  if (!client) return;

  const entry = client.documentation.id(req.params.docId);
  if (!entry) {
    return next(new AppError('Documentation entry not found', 404));
  }

  if (documentFiles.isFileEntry(entry) && req.body.driveLink !== undefined) {
    return next(new AppError('An uploaded file has no link. Only its title and description can be changed.', 400));
  }

  ['title', 'driveLink', 'description'].forEach((field) => {
    if (req.body[field] !== undefined) entry[field] = req.body[field];
  });
  await client.save();

  res.status(200).json({ success: true, data: client.documentation });
});

// @desc    Delete documentation entry
// @route   DELETE /api/clients/:id/documentation/:docId
// @access  Private
exports.deleteDocumentation = asyncHandler(async (req, res, next) => {
  const client = await loadClientForDocumentation(req, next);
  if (!client) return;

  const entry = client.documentation.id(req.params.docId);
  if (!entry) {
    return next(new AppError('Documentation entry not found', 404));
  }

  const removedFile = documentFiles.isFileEntry(entry) ? [entry] : [];
  const filename = entry.file?.filename;
  const size = entry.file?.size;
  entry.deleteOne();
  await client.save();
  if (removedFile.length) {
    // The bytes are kept for the grace period so a mistaken removal can be recovered.
    await documentFiles.markEntriesDeleted(removedFile);
    await AuditLog.log({
      user: req.user._id, action: 'delete', entity: 'client', entityId: client._id,
      description: `Removed document "${filename}" (${size} bytes) from client`,
      metadata: { filename, size }
    });
  }

  res.status(200).json({ success: true, data: client.documentation });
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
    await documentFiles.markEntriesDeleted(client.documentation || []);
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

// Helper: load folder and verify it belongs to the client in the URL
const findOwnedFolder = async (clientId, folderId) => {
  const folder = await CredentialFolder.findById(folderId);
  if (!folder || folder.client.toString() !== clientId) {
    return null;
  }
  return folder;
};

// @desc    List credential folders for a client (name + count only)
// @route   GET /api/clients/:id/credential-folders
// @access  Private
exports.getCredentialFolders = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);
  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  const folders = await CredentialFolder.find({ client: req.params.id }).sort({ createdAt: -1 });
  const data = await Promise.all(folders.map(async (folder) => {
    const credentialCount = await Credential.countDocuments({ credentialFolder: folder._id });
    return { ...folder.toObject(), credentialCount };
  }));

  res.status(200).json({
    success: true,
    count: data.length,
    data
  });
});

// @desc    Create credential folder with initial credentials
// @route   POST /api/clients/:id/credential-folders
// @access  Private
exports.createCredentialFolder = asyncHandler(async (req, res, next) => {
  const client = await Client.findById(req.params.id);
  if (!client) {
    return next(new AppError('Client not found', 404));
  }

  const folder = await CredentialFolder.create({
    client: req.params.id,
    name: req.body.name
  });

  const credentials = await Credential.insertMany(
    req.body.credentials.map((c) => ({
      credentialFolder: folder._id,
      identifier: c.identifier,
      password: c.password
    }))
  );

  res.status(201).json({
    success: true,
    data: { ...folder.toObject(), credentials }
  });
});

// @desc    Get one credential folder with its credentials
// @route   GET /api/clients/:id/credential-folders/:folderId
// @access  Private
exports.getCredentialFolder = asyncHandler(async (req, res, next) => {
  const folder = await CredentialFolder.findById(req.params.folderId)
    .populate('client', 'companyName');

  const folderClientId = folder?.client?._id?.toString?.() || folder?.client?.toString?.();
  if (!folder || folderClientId !== req.params.id) {
    return next(new AppError('Credential folder not found', 404));
  }

  const credentials = await Credential.find({ credentialFolder: folder._id }).sort({ createdAt: 1 });

  res.status(200).json({
    success: true,
    data: { ...folder.toObject(), credentials }
  });
});

// @desc    Rename credential folder
// @route   PUT /api/clients/:id/credential-folders/:folderId
// @access  Private
exports.updateCredentialFolder = asyncHandler(async (req, res, next) => {
  const folder = await findOwnedFolder(req.params.id, req.params.folderId);
  if (!folder) {
    return next(new AppError('Credential folder not found', 404));
  }

  folder.name = req.body.name;
  await folder.save();

  res.status(200).json({
    success: true,
    data: folder
  });
});

// @desc    Delete credential folder and cascade its credentials
// @route   DELETE /api/clients/:id/credential-folders/:folderId
// @access  Private
exports.deleteCredentialFolder = asyncHandler(async (req, res, next) => {
  const folder = await findOwnedFolder(req.params.id, req.params.folderId);
  if (!folder) {
    return next(new AppError('Credential folder not found', 404));
  }

  await Credential.deleteMany({ credentialFolder: folder._id });
  await folder.deleteOne();

  res.status(200).json({
    success: true,
    message: 'Credential folder deleted successfully'
  });
});

// @desc    Add a credential to a folder
// @route   POST /api/clients/:id/credential-folders/:folderId/credentials
// @access  Private
exports.addCredential = asyncHandler(async (req, res, next) => {
  const folder = await findOwnedFolder(req.params.id, req.params.folderId);
  if (!folder) {
    return next(new AppError('Credential folder not found', 404));
  }

  const credential = await Credential.create({
    credentialFolder: folder._id,
    identifier: req.body.identifier,
    password: req.body.password
  });

  res.status(201).json({
    success: true,
    data: credential
  });
});

// @desc    Update a credential
// @route   PUT /api/clients/:id/credential-folders/:folderId/credentials/:credentialId
// @access  Private
exports.updateCredential = asyncHandler(async (req, res, next) => {
  const folder = await findOwnedFolder(req.params.id, req.params.folderId);
  if (!folder) {
    return next(new AppError('Credential folder not found', 404));
  }

  const credential = await Credential.findOne({
    _id: req.params.credentialId,
    credentialFolder: folder._id
  });
  if (!credential) {
    return next(new AppError('Credential not found', 404));
  }

  if (req.body.identifier !== undefined) credential.identifier = req.body.identifier;
  if (req.body.password !== undefined) credential.password = req.body.password;
  await credential.save();

  res.status(200).json({
    success: true,
    data: credential
  });
});

// @desc    Delete a credential
// @route   DELETE /api/clients/:id/credential-folders/:folderId/credentials/:credentialId
// @access  Private
exports.deleteCredential = asyncHandler(async (req, res, next) => {
  const folder = await findOwnedFolder(req.params.id, req.params.folderId);
  if (!folder) {
    return next(new AppError('Credential folder not found', 404));
  }

  const credential = await Credential.findOneAndDelete({
    _id: req.params.credentialId,
    credentialFolder: folder._id
  });
  if (!credential) {
    return next(new AppError('Credential not found', 404));
  }

  res.status(200).json({
    success: true,
    message: 'Credential deleted successfully'
  });
});

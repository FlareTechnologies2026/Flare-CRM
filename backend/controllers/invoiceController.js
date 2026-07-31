const Invoice = require('../models/Invoice');
const Client = require('../models/Client');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { paginationResponse, buildSort, buildSearchQuery } = require('../utils/helpers');
const { generateInvoicePDF } = require('../utils/pdfGenerator');
const { emailTemplates } = require('../utils/emailService');
const { buildScopeFilter, canAccessRecord } = require('../utils/scope');

const INVOICE_OWNERSHIP_FIELDS = ['createdBy'];

// @desc    Get all invoices
// @route   GET /api/invoices
// @access  Private
exports.getInvoices = asyncHandler(async (req, res, next) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const skip = (page - 1) * limit;

  const filter = { isActive: true, ...buildScopeFilter(req.user, INVOICE_OWNERSHIP_FIELDS) };

  if (req.query.status) filter.status = req.query.status;
  if (req.query.client) filter.client = req.query.client;
  if (req.query.project) filter.project = req.query.project;
  if (req.query.type) filter.type = req.query.type;

  if (req.query.search) {
    const searchQuery = buildSearchQuery(req.query.search, ['invoiceNumber', 'title', 'description']);
    Object.assign(filter, searchQuery);
  }

  // Date filters
  if (req.query.dueDateFrom) {
    filter.dueDate = { ...filter.dueDate, $gte: new Date(req.query.dueDateFrom) };
  }
  if (req.query.dueDateTo) {
    filter.dueDate = { ...filter.dueDate, $lte: new Date(req.query.dueDateTo) };
  }

  // Overdue filter
  if (req.query.overdue === 'true') {
    filter.status = 'overdue';
  }

  const sort = buildSort(req.query.sort, req.query.order);

  const [invoices, total] = await Promise.all([
    Invoice.find(filter)
      .populate('client', 'companyName')
      .populate('project', 'name code')
      .populate('createdBy', 'firstName lastName')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    Invoice.countDocuments(filter)
  ]);

  res.status(200).json({
    success: true,
    ...paginationResponse(invoices, total, page, limit)
  });
});

// @desc    Get single invoice
// @route   GET /api/invoices/:id
// @access  Private
exports.getInvoice = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id)
    .populate('client', 'companyName contacts address billingAddress')
    .populate('project', 'name code')
    .populate('quote', 'quoteNumber title')
    .populate('lineItems.service', 'name code')
    .populate('createdBy', 'firstName lastName email')
    .populate('payments.recordedBy', 'firstName lastName');

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this invoice', 403));
  }

  res.status(200).json({
    success: true,
    data: invoice
  });
});

// @desc    Create invoice
// @route   POST /api/invoices
// @access  Private
exports.createInvoice = asyncHandler(async (req, res, next) => {
  // Generate invoice number
  const invoiceNumber = await Invoice.generateInvoiceNumber();

  // Get client billing address
  const client = await Client.findById(req.body.client);
  let billingAddress = req.body.billingAddress;

  if (!billingAddress && client) {
    billingAddress = client.billingAddress?.sameAsAddress !== false
      ? client.address
      : client.billingAddress;
  }

  const invoice = await Invoice.create({
    ...req.body,
    invoiceNumber,
    billingAddress,
    createdBy: req.user._id
  });

  res.status(201).json({
    success: true,
    data: invoice
  });
});

// @desc    Update invoice
// @route   PUT /api/invoices/:id
// @access  Private
exports.updateInvoice = asyncHandler(async (req, res, next) => {
  let invoice = await Invoice.findById(req.params.id);

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this invoice', 403));
  }

  // Don't allow updating paid invoices
  if (invoice.status === 'paid') {
    return next(new AppError('Cannot update paid invoices', 400));
  }

  invoice = await Invoice.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  });

  res.status(200).json({
    success: true,
    data: invoice
  });
});

// @desc    Send invoice
// @route   POST /api/invoices/:id/send
// @access  Private
exports.sendInvoice = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id)
    .populate('client', 'companyName contacts');

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to send this invoice', 403));
  }

  // Generate PDF
  const { filePath, fileName } = await generateInvoicePDF(invoice, invoice.client);
  invoice.pdfPath = filePath;

  // Update status
  invoice.status = 'sent';
  invoice.sentAt = new Date();
  invoice.statusHistory.push({
    status: 'sent',
    changedAt: new Date(),
    changedBy: req.user._id
  });

  await invoice.save();

  // Send email
  await emailTemplates.invoiceSent(invoice, invoice.client);

  res.status(200).json({
    success: true,
    data: invoice,
    message: 'Invoice sent successfully'
  });
});

// @desc    Add payment
// @route   POST /api/invoices/:id/payments
// @access  Private
exports.addPayment = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id)
    .populate('client', 'companyName contacts');

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to record payments on this invoice', 403));
  }

  if (invoice.balanceDue <= 0) {
    return next(new AppError('Invoice is already fully paid', 400));
  }

  if (req.body.amount > invoice.balanceDue) {
    return next(new AppError('Payment amount exceeds balance due', 400));
  }

  invoice.addPayment({
    ...req.body,
    recordedBy: req.user._id
  });

  await invoice.save();

  // Update client's total revenue
  await invoice.client.updateRevenue();

  // Send payment confirmation email
  const payment = invoice.payments[invoice.payments.length - 1];
  await emailTemplates.paymentReceived(invoice, payment, invoice.client);

  res.status(200).json({
    success: true,
    data: invoice,
    message: 'Payment recorded successfully'
  });
});

// @desc    Mark as paid
// @route   POST /api/invoices/:id/mark-paid
// @access  Private
exports.markAsPaid = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id);

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to update this invoice', 403));
  }

  // Add full payment
  invoice.addPayment({
    amount: invoice.balanceDue,
    method: req.body.method || 'other',
    transactionId: req.body.transactionId,
    notes: 'Marked as paid',
    recordedBy: req.user._id
  });

  await invoice.save();

  res.status(200).json({
    success: true,
    data: invoice
  });
});

// @desc    Send reminder
// @route   POST /api/invoices/:id/reminder
// @access  Private
exports.sendReminder = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id)
    .populate('client', 'companyName contacts');

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to send reminders for this invoice', 403));
  }

  if (invoice.status === 'paid') {
    return next(new AppError('Invoice is already paid', 400));
  }

  // Send reminder email
  await emailTemplates.invoiceOverdue(invoice, invoice.client);

  // Record reminder sent
  invoice.remindersSent.push({
    type: invoice.status === 'overdue' ? 'overdue' : 'due'
  });

  await invoice.save();

  res.status(200).json({
    success: true,
    message: 'Reminder sent successfully'
  });
});

// @desc    Generate PDF
// @route   GET /api/invoices/:id/pdf
// @access  Private
exports.generatePDF = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id)
    .populate('client', 'companyName contacts address billingAddress');

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to access this invoice', 403));
  }

  const { filePath, fileName } = await generateInvoicePDF(invoice, invoice.client);
  invoice.pdfPath = filePath;
  await invoice.save();

  res.download(filePath, fileName);
});

// @desc    Create recurring invoice
// @route   POST /api/invoices/:id/recurring
// @access  Private
exports.createRecurring = asyncHandler(async (req, res, next) => {
  const parentInvoice = await Invoice.findById(req.params.id);

  if (!parentInvoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, parentInvoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to recur this invoice', 403));
  }

  // Generate new invoice from parent
  const invoiceNumber = await Invoice.generateInvoiceNumber();

  const newInvoice = await Invoice.create({
    invoiceNumber,
    client: parentInvoice.client,
    project: parentInvoice.project,
    title: parentInvoice.title,
    description: parentInvoice.description,
    type: 'recurring',
    lineItems: parentInvoice.lineItems,
    discountType: parentInvoice.discountType,
    discountValue: parentInvoice.discountValue,
    taxRate: parentInvoice.taxRate,
    dueDate: new Date(Date.now() + (parentInvoice.client?.paymentTerms || 30) * 24 * 60 * 60 * 1000),
    billingAddress: parentInvoice.billingAddress,
    paymentTerms: parentInvoice.paymentTerms,
    recurring: {
      isRecurring: true,
      parentInvoice: parentInvoice._id
    },
    createdBy: req.user._id
  });

  // Update parent invoice
  parentInvoice.recurring.lastGeneratedAt = new Date();
  await parentInvoice.save();

  res.status(201).json({
    success: true,
    data: newInvoice
  });
});

// @desc    Cancel invoice
// @route   POST /api/invoices/:id/cancel
// @access  Private/Admin
exports.cancelInvoice = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id);

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to cancel this invoice', 403));
  }

  if (invoice.paidAmount > 0) {
    return next(new AppError('Cannot cancel invoice with payments', 400));
  }

  invoice.status = 'cancelled';
  invoice.statusHistory.push({
    status: 'cancelled',
    changedAt: new Date(),
    changedBy: req.user._id,
    notes: req.body.reason
  });

  await invoice.save();

  res.status(200).json({
    success: true,
    data: invoice
  });
});

// @desc    Delete invoice (soft delete)
// @route   DELETE /api/invoices/:id
// @access  Private/Admin
exports.deleteInvoice = asyncHandler(async (req, res, next) => {
  const invoice = await Invoice.findById(req.params.id);

  if (!invoice) {
    return next(new AppError('Invoice not found', 404));
  }

  if (!canAccessRecord(req.user, invoice, INVOICE_OWNERSHIP_FIELDS)) {
    return next(new AppError('Not authorized to delete this invoice', 403));
  }

  // Superadmin can force-delete anything
  if (req.user.role === 'superadmin') {
    await Invoice.findByIdAndDelete(req.params.id);
  } else {
    if (invoice.paidAmount > 0) {
      return next(new AppError('Cannot delete invoice with payments', 400));
    }
    invoice.isActive = false;
    await invoice.save();
  }

  res.status(200).json({
    success: true,
    message: 'Invoice deleted successfully'
  });
});

// @desc    Get invoice statistics
// @route   GET /api/invoices/stats
// @access  Private
exports.getInvoiceStats = asyncHandler(async (req, res, next) => {
  const baseMatch = { isActive: true, ...buildScopeFilter(req.user, INVOICE_OWNERSHIP_FIELDS) };

  const stats = await Invoice.aggregate([
    { $match: baseMatch },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalAmount: { $sum: '$totalAmount' },
        paidAmount: { $sum: '$paidAmount' },
        balanceDue: { $sum: '$balanceDue' }
      }
    }
  ]);

  const overdueStats = await Invoice.aggregate([
    { $match: { ...baseMatch, status: 'overdue' } },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        totalOverdue: { $sum: '$balanceDue' }
      }
    }
  ]);

  const monthlyRevenue = await Invoice.aggregate([
    { $match: { ...baseMatch, status: 'paid' } },
    {
      $group: {
        _id: {
          year: { $year: '$paidDate' },
          month: { $month: '$paidDate' }
        },
        revenue: { $sum: '$totalAmount' },
        count: { $sum: 1 }
      }
    },
    { $sort: { '_id.year': -1, '_id.month': -1 } },
    { $limit: 12 }
  ]);

  res.status(200).json({
    success: true,
    data: {
      byStatus: stats,
      overdue: overdueStats[0] || { count: 0, totalOverdue: 0 },
      monthlyRevenue
    }
  });
});

// @desc    Get overdue invoices
// @route   GET /api/invoices/overdue
// @access  Private
exports.getOverdueInvoices = asyncHandler(async (req, res, next) => {
  // Update overdue status first (admin status sync only affects records they own)
  await Invoice.updateMany(
    {
      isActive: true,
      status: { $in: ['sent', 'viewed', 'partially_paid'] },
      dueDate: { $lt: new Date() },
      balanceDue: { $gt: 0 },
      ...buildScopeFilter(req.user, INVOICE_OWNERSHIP_FIELDS)
    },
    { status: 'overdue' }
  );

  const invoices = await Invoice.find({
    isActive: true,
    status: 'overdue',
    ...buildScopeFilter(req.user, INVOICE_OWNERSHIP_FIELDS)
  })
    .populate('client', 'companyName contacts')
    .sort({ dueDate: 1 });

  res.status(200).json({
    success: true,
    data: invoices
  });
});

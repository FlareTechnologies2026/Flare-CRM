const Expense = require('../models/Expense');
const Settings = require('../models/Settings');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');
const { emailTemplates } = require('../utils/emailService');

const EXPENSE_OWNERSHIP_FIELDS = ['createdBy', 'paidBy'];

// @desc    Get all expenses
// @route   GET /api/expenses
// @access  Private
const getExpenses = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 20;
  const skip = (page - 1) * limit;

  const query = { isActive: true, ...buildScopeFilter(req.user, EXPENSE_OWNERSHIP_FIELDS) };

  // Filter by category
  if (req.query.category) {
    query.category = req.query.category;
  }

  // Filter by paidBy
  if (req.query.paidBy) {
    query.paidBy = req.query.paidBy;
  }

  // Filter by date range
  if (req.query.startDate || req.query.endDate) {
    query.date = {};
    if (req.query.startDate) query.date.$gte = new Date(req.query.startDate);
    if (req.query.endDate) query.date.$lte = new Date(req.query.endDate);
  }

  // Search
  if (req.query.search) {
    query.$or = [
      { description: { $regex: req.query.search, $options: 'i' } },
      { remarks: { $regex: req.query.search, $options: 'i' } }
    ];
  }

  const total = await Expense.countDocuments(query);
  const expenses = await Expense.find(query)
    .populate('paidBy', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName')
    .sort({ date: -1 })
    .skip(skip)
    .limit(limit);

  res.status(200).json({
    success: true,
    data: expenses,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  });
});

// @desc    Create expense
// @route   POST /api/expenses
// @access  Private
const createExpense = asyncHandler(async (req, res) => {
  req.body.createdBy = req.user.id;

  const expense = await Expense.create(req.body);

  const populated = await Expense.findById(expense._id)
    .populate('paidBy', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName');

  let emailStatus;
  if (req.body.notifyByEmail === true || req.body.notifyByEmail === 'true') {
    emailStatus = { requested: true, adminSent: false, confirmationSent: false, errors: [] };
    try {
      const recipient = await Settings.getValue('expense_notification_recipient', '');
      if (recipient) {
        const adminResult = await emailTemplates.expenseLoggedAdmin(populated, recipient);
        emailStatus.adminSent = !!adminResult?.success;
        if (!adminResult?.success) emailStatus.errors.push('Finance/admin copy failed to send');
      } else {
        console.warn('[expenses] notifyByEmail requested but no expense_notification_recipient configured — skipping admin email');
      }
      const confirmResult = await emailTemplates.expenseLoggedConfirmation(populated);
      emailStatus.confirmationSent = !!confirmResult?.success;
      if (!confirmResult?.success) emailStatus.errors.push('Confirmation email failed to send');
    } catch (err) {
      console.error('Expense notification email error:', err);
      emailStatus.errors.push('Notification email failed to send');
    }
  }

  res.status(201).json({
    success: true,
    data: populated,
    message: 'Expense created successfully',
    emailStatus
  });
});

// @desc    Get single expense
// @route   GET /api/expenses/:id
// @access  Private
const getExpense = asyncHandler(async (req, res) => {
  const expense = await Expense.findById(req.params.id)
    .populate('paidBy', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName');

  if (!expense || !expense.isActive) {
    throw new AppError('Expense not found', 404);
  }

  if (!canAccessRecord(req.user, expense, EXPENSE_OWNERSHIP_FIELDS)) {
    throw new AppError('Not authorized to access this expense', 403);
  }

  res.status(200).json({
    success: true,
    data: expense
  });
});

// @desc    Update expense
// @route   PUT /api/expenses/:id
// @access  Private
const updateExpense = asyncHandler(async (req, res) => {
  let expense = await Expense.findById(req.params.id);

  if (!expense || !expense.isActive) {
    throw new AppError('Expense not found', 404);
  }

  if (!canAccessRecord(req.user, expense, EXPENSE_OWNERSHIP_FIELDS)) {
    throw new AppError('Not authorized to update this expense', 403);
  }

  // Receipt is mandatory — block saving if this expense still has none and no new one was uploaded
  if (!expense.receipt?.data && !req.body.receipt) {
    throw new AppError('This expense is missing a receipt — please attach one', 400);
  }

  expense = await Expense.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  })
    .populate('paidBy', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName');

  let emailStatus;
  if (req.body.notifyByEmail === true || req.body.notifyByEmail === 'true') {
    emailStatus = { requested: true, adminSent: false, confirmationSent: false, errors: [] };
    try {
      const recipient = await Settings.getValue('expense_notification_recipient', '');
      if (recipient) {
        const adminResult = await emailTemplates.expenseLoggedAdmin(expense, recipient);
        emailStatus.adminSent = !!adminResult?.success;
        if (!adminResult?.success) emailStatus.errors.push('Finance/admin copy failed to send');
      } else {
        console.warn('[expenses] notifyByEmail requested but no expense_notification_recipient configured — skipping admin email');
      }
      const confirmResult = await emailTemplates.expenseLoggedConfirmation(expense);
      emailStatus.confirmationSent = !!confirmResult?.success;
      if (!confirmResult?.success) emailStatus.errors.push('Confirmation email failed to send');
    } catch (err) {
      console.error('Expense notification email error:', err);
      emailStatus.errors.push('Notification email failed to send');
    }
  }

  res.status(200).json({
    success: true,
    data: expense,
    message: 'Expense updated successfully',
    emailStatus
  });
});

// @desc    Delete expense (soft delete)
// @route   DELETE /api/expenses/:id
// @access  Private
const deleteExpense = asyncHandler(async (req, res) => {
  const expense = await Expense.findById(req.params.id);

  if (!expense || !expense.isActive) {
    throw new AppError('Expense not found', 404);
  }

  if (!canAccessRecord(req.user, expense, EXPENSE_OWNERSHIP_FIELDS)) {
    throw new AppError('Not authorized to delete this expense', 403);
  }

  if (req.user.role === 'superadmin') {
    await Expense.findByIdAndDelete(req.params.id);
  } else {
    expense.isActive = false;
    await expense.save();
  }

  res.status(200).json({
    success: true,
    message: 'Expense deleted successfully'
  });
});

module.exports = {
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense
};

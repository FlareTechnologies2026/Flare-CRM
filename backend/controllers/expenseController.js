const Expense = require('../models/Expense');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');
const { getCurrentCycleBounds, getJustCompletedCycleBounds } = require('../utils/expenseCycle');
const {
  SNACKS_CATEGORY,
  getSnacksBudget,
  withSnacksLock,
  assertSnacksWithinLimit
} = require('../utils/snacksLimit');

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

  let expense;
  if (req.body.category === SNACKS_CATEGORY) {
    // Check + insert under a per-month lock so concurrent submissions can't both
    // pass the check and push the shared total past the limit.
    const expenseDate = req.body.date || new Date();
    expense = await withSnacksLock(expenseDate, async () => {
      await assertSnacksWithinLimit({ amount: req.body.amount, date: expenseDate });
      return Expense.create(req.body);
    });
  } else {
    expense = await Expense.create(req.body);
  }

  const populated = await Expense.findById(expense._id)
    .populate('paidBy', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName');

  res.status(201).json({
    success: true,
    data: populated,
    message: 'Expense created successfully'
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

  const applyUpdate = () => Expense.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  })
    .populate('paidBy', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName');

  // Re-check the Snacks limit when the update touches category/amount/date and the
  // result is a Snacks expense (the expense itself is excluded from the total).
  const touchesLimit = ['category', 'amount', 'date'].some((f) => req.body[f] !== undefined);
  const finalCategory = req.body.category ?? expense.category;
  if (touchesLimit && finalCategory === SNACKS_CATEGORY) {
    const finalDate = req.body.date ?? expense.date;
    const finalAmount = req.body.amount ?? expense.amount;
    expense = await withSnacksLock(finalDate, async () => {
      await assertSnacksWithinLimit({ amount: finalAmount, date: finalDate, excludeId: expense._id });
      return applyUpdate();
    });
  } else {
    expense = await applyUpdate();
  }

  res.status(200).json({
    success: true,
    data: expense,
    message: 'Expense updated successfully'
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

// @desc    Unsettled expense totals grouped by paidBy (current cycle)
// @route   GET /api/expenses/current-cycle-summary
// @access  Private
const getCurrentCycleSummary = asyncHandler(async (req, res) => {
  const { start, end } = getCurrentCycleBounds();
  const grouped = await Expense.aggregate([
    { $match: { isActive: true, settledAt: null, date: { $gte: start, $lte: end } } },
    { $group: { _id: '$paidBy', total: { $sum: '$amount' } } }
  ]);

  const users = await User.find({ _id: { $in: grouped.map((g) => g._id) } })
    .select('firstName lastName');
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  const data = grouped
    .map((g) => {
      const user = userById.get(g._id.toString());
      if (!user) return null;
      return {
        user: { _id: user._id, firstName: user.firstName, lastName: user.lastName },
        total: g.total
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.total - a.total);

  res.status(200).json({ success: true, data });
});

// @desc    Shared monthly Snacks budget (IST calendar month of ?date, default today)
// @route   GET /api/expenses/snacks-budget
// @access  Private
const getSnacksBudgetInfo = asyncHandler(async (req, res) => {
  const date = req.query.date ? new Date(req.query.date) : new Date();
  if (isNaN(date.getTime())) {
    throw new AppError('Invalid date', 400);
  }
  res.status(200).json({ success: true, data: await getSnacksBudget(date) });
});

// Expenses in the previous cycle that are safe to permanently delete:
// settled, or already soft-deleted — never active and unsettled.
const buildClearableFilter = (start, end) => ({
  date: { $gte: start, $lte: end },
  $or: [{ settledAt: { $ne: null } }, { isActive: false }]
});

const buildSkippedUnsettledFilter = (start, end) => ({
  date: { $gte: start, $lte: end },
  isActive: true,
  settledAt: null
});

// @desc    Preview of what "Clear Previous Expenses" would delete
// @route   GET /api/expenses/previous-cycle
// @access  Private/Superadmin
const getPreviousCycleInfo = asyncHandler(async (req, res) => {
  const { start, end, label } = getJustCompletedCycleBounds();

  const [clearableCount, skippedUnsettledCount] = await Promise.all([
    Expense.countDocuments(buildClearableFilter(start, end)),
    Expense.countDocuments(buildSkippedUnsettledFilter(start, end))
  ]);

  res.status(200).json({
    success: true,
    data: { label, start, end, clearableCount, skippedUnsettledCount }
  });
});

// @desc    Permanently delete the previous cycle's settled/soft-deleted expenses
// @route   POST /api/expenses/clear-previous-cycle
// @access  Private/Superadmin
const clearPreviousCycle = asyncHandler(async (req, res) => {
  const { confirmation, cycleEnd } = req.body;

  if (!confirmation || confirmation.trim().toLowerCase() !== 'clear previous expenses') {
    throw new AppError('Confirmation phrase does not match', 400);
  }

  const { start, end, label } = getJustCompletedCycleBounds();

  if (!cycleEnd || new Date(cycleEnd).getTime() !== end.getTime()) {
    throw new AppError(
      'The previous cycle changed while this dialog was open. Please reopen it and try again.',
      409
    );
  }

  const skippedUnsettledCount = await Expense.countDocuments(buildSkippedUnsettledFilter(start, end));

  const result = await Expense.deleteMany(buildClearableFilter(start, end));
  const deletedCount = result.deletedCount || 0;

  await AuditLog.log({
    user: req.user._id,
    action: 'delete',
    entity: 'expense',
    description: `Cleared ${deletedCount} expense(s) for cycle ${label}`,
    ipAddress: req.ip
  });

  res.status(200).json({
    success: true,
    message: `Cleared ${deletedCount} expense(s) for cycle ${label}`,
    data: { deletedCount, skippedUnsettledCount, label, start, end }
  });
});

module.exports = {
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  getCurrentCycleSummary,
  getSnacksBudgetInfo,
  getPreviousCycleInfo,
  clearPreviousCycle
};

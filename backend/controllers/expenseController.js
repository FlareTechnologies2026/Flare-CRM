const Expense = require('../models/Expense');
const User = require('../models/User');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { buildScopeFilter, canAccessRecord, isAdmin } = require('../utils/scope');

const EXPENSE_OWNERSHIP_FIELDS = ['createdBy', 'paidBy', 'splitBetween'];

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
    .populate('splitBetween', 'firstName lastName email')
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
    .populate('splitBetween', 'firstName lastName email')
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
    .populate('splitBetween', 'firstName lastName email')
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

  // Recalculate splitAmount if amount or splitBetween changed
  if (req.body.amount || req.body.splitBetween) {
    const amount = req.body.amount || expense.amount;
    const splitBetween = req.body.splitBetween || expense.splitBetween;
    req.body.splitAmount = amount / splitBetween.length;
  }

  expense = await Expense.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true
  })
    .populate('paidBy', 'firstName lastName email')
    .populate('splitBetween', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName');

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

// @desc    Get settlement summary - calculates payables/receivables between all users
// @route   GET /api/expenses/settlement
// @access  Private
const getSettlement = asyncHandler(async (req, res) => {
  // Non-admins only see expenses they're part of
  const expenseFilter = {
    isActive: true,
    ...buildScopeFilter(req.user, EXPENSE_OWNERSHIP_FIELDS)
  };
  const expenses = await Expense.find(expenseFilter)
    .populate('paidBy', 'firstName lastName email')
    .populate('splitBetween', 'firstName lastName email');

  // Build a map of each user's net balance
  // Positive balance = others owe this person (receivable)
  // Negative balance = this person owes others (payable)
  const balances = {};

  for (const expense of expenses) {
    const payerId = expense.paidBy._id.toString();
    const perPersonShare = expense.amount / expense.splitBetween.length;

    // Initialize payer if not exists
    if (!balances[payerId]) {
      balances[payerId] = {
        user: expense.paidBy,
        totalPaid: 0,
        totalOwed: 0,
        netBalance: 0
      };
    }

    // The payer paid the full amount
    balances[payerId].totalPaid += expense.amount;

    // Each person in splitBetween owes their share
    for (const person of expense.splitBetween) {
      const personId = person._id.toString();

      if (!balances[personId]) {
        balances[personId] = {
          user: person,
          totalPaid: 0,
          totalOwed: 0,
          netBalance: 0
        };
      }

      balances[personId].totalOwed += perPersonShare;
    }
  }

  // Calculate net balance for each person
  const settlement = Object.values(balances).map(entry => ({
    user: entry.user,
    totalPaid: Math.round(entry.totalPaid * 100) / 100,
    totalOwed: Math.round(entry.totalOwed * 100) / 100,
    netBalance: Math.round((entry.totalPaid - entry.totalOwed) * 100) / 100
  }));

  // Sort by net balance descending (receivables first)
  settlement.sort((a, b) => b.netBalance - a.netBalance);

  res.status(200).json({
    success: true,
    data: settlement
  });
});

module.exports = {
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  getSettlement
};

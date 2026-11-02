const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { canModifyExpense, canManageAll } = require('../utils/expenseAccess');
const { currentPeriod } = require('../utils/expensePeriods');
const { istDayRange } = require('../utils/istDate');
const { safeFilename } = require('../utils/expenseReceipt');
const budgets = require('../services/expenseBudgets');

const TRACKED_FIELDS = ['description', 'amount', 'category', 'remarks', 'paidBy', 'date'];
const EXPORT_ROW_CAP = 5000;
const PERSON = 'firstName lastName email';

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const scalar = (v) => (v instanceof Date ? v.toISOString() : v && typeof v === 'object' ? idOf(v) : v);

// Receipt bytes are never part of a list or detail response; clients get this summary and fetch the file separately.
const withoutReceiptBytes = (doc) => {
  const e = doc.toObject ? doc.toObject() : doc;
  const r = e.receipt || {};
  return { ...e, receipt: { filename: r.filename, contentType: r.contentType, size: r.size, hasReceipt: !!(r.contentType || r.data) } };
};

// What the caller may do with this row, so the UI can hide controls. The server re-checks on every request.
function withAccess(user, doc) {
  const e = withoutReceiptBytes(doc);
  const perms = user.permissions || [];
  const can = (perm) => user.role === 'superadmin' || perms.includes(perm);
  const modify = canModifyExpense(user, e);
  const superadmin = user.role === 'superadmin';
  const row = {
    ...e,
    status: e.settledAt ? 'settled' : 'outstanding',
    access: {
      canEdit: modify.allowed && can('expenses.edit'),
      canDelete: modify.allowed && can('expenses.delete'),
      canHide: superadmin && !!e.settledAt && !e.hiddenAt,
      canRestore: superadmin && !!e.hiddenAt,
      reason: modify.allowed ? null : modify.message
    }
  };
  // Hiding is the superadmin's housekeeping: nobody else sees that it happened or why.
  if (!superadmin) { delete row.hiddenAt; delete row.hiddenBy; delete row.hideReason; }
  return row;
}

const populateExpense = (q) => q
  .populate('paidBy', PERSON)
  .populate('createdBy', 'firstName lastName')
  .populate('settlementId', 'reference');

function buildListFilter(q) {
  const filter = { isActive: true };
  if (q.category) filter.category = q.category;
  if (q.paidBy) filter.paidBy = new mongoose.Types.ObjectId(q.paidBy);
  if (q.status === 'outstanding') filter.settledAt = null;
  if (q.status === 'settled') filter.settledAt = { $ne: null };
  if (q.startDate || q.endDate) {
    filter.date = {};
    if (q.startDate) filter.date.$gte = istDayRange(q.startDate).start;
    if (q.endDate) filter.date.$lt = istDayRange(q.endDate).end; // the whole end day is included
  }
  if (q.minAmount != null || q.maxAmount != null) {
    filter.amount = {};
    if (q.minAmount != null) filter.amount.$gte = q.minAmount;
    if (q.maxAmount != null) filter.amount.$lte = q.maxAmount;
  }
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' };
    filter.$or = [{ description: rx }, { remarks: rx }];
  }
  return filter;
}

const SORTS = {
  date_desc: { date: -1, _id: -1 },
  date_asc: { date: 1, _id: 1 },
  amount_desc: { amount: -1, _id: -1 },
  amount_asc: { amount: 1, _id: 1 }
};

async function assertActiveUser(id) {
  const target = await User.findById(id).select('isActive');
  if (!target || !target.isActive) throw new AppError('The selected person is not an active user', 400);
}

const audit = (req, action, expenseId, description, extra = {}) => AuditLog.log({
  user: req.user._id,
  action,
  entity: 'expense',
  entityId: expenseId,
  description,
  ipAddress: req.ip,
  ...extra
});

// @desc    List expenses (everyone with expenses.view sees the company's expenses)
// @route   GET /api/expenses
const getExpenses = asyncHandler(async (req, res) => {
  const { page, limit, sort } = req.query;
  const filter = buildListFilter(req.query);
  // Only the superadmin's list can leave hidden rows out. Everyone else always sees every expense, and the CSV export
  // (which uses buildListFilter directly) always includes them.
  if (req.user.role === 'superadmin') {
    if (req.query.hidden === 'only') filter.hiddenAt = { $ne: null };
    else if (req.query.hidden !== 'include') filter.hiddenAt = null;
  }
  const [total, rows] = await Promise.all([
    Expense.countDocuments(filter),
    populateExpense(Expense.find(filter).select('-receipt.data'))
      .sort(SORTS[sort])
      .skip((page - 1) * limit)
      .limit(limit)
  ]);

  res.status(200).json({
    success: true,
    data: rows.map((r) => withAccess(req.user, r)),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
  });
});

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheets run cells that start with these as formulas
  return `"${s.replace(/"/g, '""')}"`;
};

// @desc    CSV of the filtered list (same view rule as the list)
// @route   GET /api/expenses/export
const exportExpenses = asyncHandler(async (req, res) => {
  const rows = await populateExpense(Expense.find(buildListFilter(req.query)).select('-receipt.data'))
    .sort(SORTS[req.query.sort])
    .limit(EXPORT_ROW_CAP);

  const head = ['Date', 'Employee', 'Category', 'Description', 'Amount', 'Status', 'Settlement', 'Remarks'];
  const lines = rows.map((e) => [
    e.date ? e.date.toISOString().slice(0, 10) : '',
    e.paidBy ? `${e.paidBy.firstName} ${e.paidBy.lastName}` : 'Unknown user',
    e.category,
    e.description,
    Number(e.amount).toFixed(2),
    e.settledAt ? 'Settled' : 'Outstanding',
    e.settlementId ? e.settlementId.reference : e.settledAt ? 'Legacy' : '',
    e.remarks || ''
  ].map(csvCell).join(','));

  await audit(req, 'export', undefined, `Exported ${rows.length} expense(s) to CSV`);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="expenses.csv"');
  res.set('X-Content-Type-Options', 'nosniff');
  res.status(200).send(`${[head.map(csvCell).join(','), ...lines].join('\r\n')}\r\n`);
});

// @desc    Create expense. Ordinary users create for themselves only.
// @route   POST /api/expenses
const createExpense = asyncHandler(async (req, res) => {
  if (!req.receipt) throw new AppError('Please attach a receipt (PDF, JPG or PNG)', 400);

  const me = String(req.user._id);
  const paidBy = req.body.paidBy || me;
  if (paidBy !== me) {
    if (!canManageAll(req.user)) throw new AppError('You can only add expenses for yourself', 403);
    await assertActiveUser(paidBy);
  }

  const payload = {
    description: req.body.description,
    amount: req.body.amount,
    category: req.body.category,
    remarks: req.body.remarks,
    date: req.body.date || new Date(),
    paidBy,
    createdBy: req.user._id,
    receipt: req.receipt
  };

  // Check the shared category limit and insert under a per-category, per-month lock so concurrent submissions
  // cannot both pass the check and push the total past the limit.
  const expense = await budgets.withBudgetLock(payload.category, payload.date, async () => {
    await budgets.assertWithinLimit({ category: payload.category, amount: payload.amount, date: payload.date });
    return Expense.create(payload);
  });

  await audit(req, 'create', expense._id, `Added expense "${expense.description}" (${expense.category})`, {
    changes: { after: { description: expense.description, amount: expense.amount, category: expense.category, paidBy, date: expense.date, receipt: { filename: req.receipt.filename, size: req.receipt.size } } }
  });

  const populated = await populateExpense(Expense.findById(expense._id).select('-receipt.data'));
  res.status(201).json({ success: true, data: withAccess(req.user, populated), message: 'Expense created successfully' });
});

// @desc    Get single expense
// @route   GET /api/expenses/:id
const getExpense = asyncHandler(async (req, res) => {
  const expense = await populateExpense(Expense.findById(req.params.id).select('-receipt.data'));
  if (!expense || !expense.isActive) throw new AppError('Expense not found', 404);
  res.status(200).json({ success: true, data: withAccess(req.user, expense) });
});

// @desc    Stream the receipt of one expense (same view rule as the list)
// @route   GET /api/expenses/:id/receipt
const getReceipt = asyncHandler(async (req, res) => {
  const expense = await Expense.findById(req.params.id).select('isActive receipt');
  if (!expense || !expense.isActive || !expense.receipt || !expense.receipt.data) {
    throw new AppError('Receipt not found', 404);
  }
  const type = ['application/pdf', 'image/jpeg', 'image/png'].includes(expense.receipt.contentType)
    ? expense.receipt.contentType
    : 'application/octet-stream';
  const ext = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }[type] || 'bin';
  const bytes = Buffer.from(expense.receipt.data, 'base64');
  res.set({
    'Content-Type': type,
    'Content-Length': String(bytes.length),
    'Content-Disposition': `inline; filename="${safeFilename(expense.receipt.filename, ext)}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store'
  });
  res.status(200).send(bytes);
});

// @desc    Update expense (owner, submitter while unsettled, expenses.manage_all, or superadmin)
// @route   PUT /api/expenses/:id
const updateExpense = asyncHandler(async (req, res) => {
  const expense = await Expense.findById(req.params.id);
  if (!expense || !expense.isActive) throw new AppError('Expense not found', 404);

  const decision = canModifyExpense(req.user, expense);
  if (!decision.allowed) throw new AppError(decision.message, decision.status);

  if (req.body.paidBy && req.body.paidBy !== idOf(expense.paidBy)) {
    if (!canManageAll(req.user)) throw new AppError('You cannot assign an expense to someone else', 403);
    await assertActiveUser(req.body.paidBy);
  }

  // Proof is mandatory: block saving if the expense would end up with no receipt
  if (!(expense.receipt && (expense.receipt.data || expense.receipt.contentType)) && !req.receipt) {
    throw new AppError('This expense is missing a receipt, please attach one', 400);
  }

  const changes = {};
  ['description', 'amount', 'category', 'remarks', 'paidBy', 'date'].forEach((f) => {
    if (req.body[f] !== undefined) changes[f] = req.body[f];
  });
  if (req.receipt) changes.receipt = req.receipt;

  const finalCategory = changes.category ?? expense.category;
  const finalDate = changes.date ?? expense.date;
  const finalAmount = changes.amount ?? expense.amount;
  const touchesLimit = ['category', 'amount', 'date'].some((f) => changes[f] !== undefined);

  // Only an unsettled, active row is updated, so an edit cannot land on an expense that is being settled.
  const applyUpdate = async () => {
    const updated = await Expense.findOneAndUpdate(
      { _id: expense._id, isActive: true, settledAt: null },
      { $set: changes },
      { new: true, runValidators: true }
    );
    if (!updated) throw new AppError('This expense was settled or removed while you were editing it', 409);
    return updated;
  };

  if (touchesLimit) {
    // The destination month is checked under its lock (the edited expense is left out of the total); the source month
    // only loses spend, so it needs no check.
    await budgets.withBudgetLock(finalCategory, finalDate, async () => {
      await budgets.assertWithinLimit({ category: finalCategory, amount: finalAmount, date: finalDate, excludeId: expense._id });
      await applyUpdate();
    });
  } else {
    await applyUpdate();
  }

  const before = {};
  const after = {};
  TRACKED_FIELDS.forEach((f) => {
    if (changes[f] !== undefined && scalar(changes[f]) !== scalar(expense[f])) {
      before[f] = scalar(expense[f]);
      after[f] = scalar(changes[f]);
    }
  });
  if (req.receipt) {
    before.receipt = { filename: expense.receipt && expense.receipt.filename, size: expense.receipt && expense.receipt.size };
    after.receipt = { filename: req.receipt.filename, size: req.receipt.size };
  }
  await audit(req, 'update', expense._id, `Updated expense "${expense.description}"`, { changes: { before, after } });

  const populated = await populateExpense(Expense.findById(expense._id).select('-receipt.data'));
  res.status(200).json({ success: true, data: withAccess(req.user, populated), message: 'Expense updated successfully' });
});

// @desc    Delete expense. Always a soft delete: the row and its receipt are kept, with who / when / why.
// @route   DELETE /api/expenses/:id
const deleteExpense = asyncHandler(async (req, res) => {
  const expense = await Expense.findById(req.params.id).select('-receipt.data');
  if (!expense || !expense.isActive) throw new AppError('Expense not found', 404);

  const decision = canModifyExpense(req.user, expense);
  if (!decision.allowed) throw new AppError(decision.message, decision.status);

  const reason = (req.body && req.body.reason) || undefined;
  const removed = await Expense.findOneAndUpdate(
    { _id: expense._id, isActive: true, settledAt: null },
    { $set: { isActive: false, deletedAt: new Date(), deletedBy: req.user._id, ...(reason ? { deleteReason: reason } : {}) } }
  );
  if (!removed) throw new AppError('This expense was settled or removed while you were deleting it', 409);

  await audit(req, 'delete', expense._id, `Deleted expense "${expense.description}"`, {
    metadata: { reason: reason || null, amount: expense.amount, category: expense.category }
  });
  res.status(200).json({ success: true, message: 'Expense deleted successfully' });
});

// @desc    Unsettled expense totals grouped by paidBy for the current IST period (1st-15th or 16th-end)
// @route   GET /api/expenses/current-cycle-summary
const getCurrentCycleSummary = asyncHandler(async (req, res) => {
  const period = currentPeriod();
  const grouped = await Expense.aggregate([
    { $match: { isActive: true, settledAt: null, date: { $gte: period.start, $lt: period.end } } },
    { $group: { _id: '$paidBy', paise: { $sum: { $round: [{ $multiply: ['$amount', 100] }, 0] } } } }
  ]);

  const users = await User.find({ _id: { $in: grouped.map((g) => g._id) } }).select('firstName lastName');
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  const data = grouped
    .map((g) => {
      const user = userById.get(g._id.toString());
      return user ? { user: { _id: user._id, firstName: user.firstName, lastName: user.lastName }, total: g.paise / 100 } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.total - a.total);

  res.status(200).json({ success: true, data, period: { label: period.label, startKey: period.startKey, endKey: period.endKey } });
});

// @desc    Usage of every category's shared monthly limit for an IST month (?month=YYYY-MM, default this month)
// @route   GET /api/expenses/budgets
const getBudgets = asyncHandler(async (req, res) => {
  const date = req.query.month ? new Date(`${req.query.month}-15T06:30:00Z`) : new Date();
  res.status(200).json({ success: true, data: await budgets.getOverview(date) });
});

// @desc    Set a category's monthly limit (superadmin). Lowering it below current spend is allowed and flagged.
// @route   PUT /api/expenses/budgets/:category
const setBudget = asyncHandler(async (req, res) => {
  const { category } = req.params;
  const result = await budgets.setLimit(category, req.body.monthlyLimit, req.user);
  await audit(req, 'update', undefined, `Set the monthly ${category} limit to ₹${req.body.monthlyLimit}`, {
    changes: { before: result.before, after: result.after },
    metadata: { kind: 'budget_limit', category, belowCurrentSpend: result.belowCurrentSpend, spent: result.spent, month: result.month }
  });
  res.status(200).json({
    success: true,
    data: { category, monthlyLimit: req.body.monthlyLimit, belowCurrentSpend: result.belowCurrentSpend, spent: result.spent, month: result.month },
    message: result.belowCurrentSpend
      ? 'Limit saved. It is below what has already been spent this month; existing expenses are not affected.'
      : 'Limit saved'
  });
});

module.exports = {
  getExpenses,
  exportExpenses,
  getExpense,
  getReceipt,
  createExpense,
  updateExpense,
  deleteExpense,
  getCurrentCycleSummary,
  getBudgets,
  setBudget
};

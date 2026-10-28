const mongoose = require('mongoose');
const { EXPENSE_CATEGORIES } = require('../utils/expenseCategories');

// The shared monthly limit of one expense category: the combined spend of everyone for an IST calendar month.
// No row means "not configured" (see services/expenseBudgets.js); a limit of 0 means nothing is allowed.
const expenseCategoryBudgetSchema = new mongoose.Schema({
  category: { type: String, required: true, enum: EXPENSE_CATEGORIES, unique: true },
  monthlyLimit: { type: Number, required: true, min: 0, max: 100000000 },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('ExpenseCategoryBudget', expenseCategoryBudgetSchema);

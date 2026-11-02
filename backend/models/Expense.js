const mongoose = require('mongoose');
const { EXPENSE_CATEGORIES } = require('../utils/expenseCategories');

const expenseSchema = new mongoose.Schema({
  description: {
    type: String,
    required: [true, 'Please add a description'],
    trim: true,
    maxlength: [200, 'Description cannot be more than 200 characters']
  },
  amount: {
    type: Number,
    required: [true, 'Please add the expense amount'],
    min: [0, 'Amount cannot be negative']
  },
  category: {
    type: String,
    required: [true, 'Please select a category'],
    enum: EXPENSE_CATEGORIES
  },
  remarks: {
    type: String,
    trim: true,
    maxlength: [500, 'Remarks cannot be more than 500 characters']
  },
  paidBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Please specify who paid']
  },
  receipt: {
    data: { type: String },
    contentType: { type: String },
    filename: { type: String },
    size: { type: Number }
  },
  date: {
    type: Date,
    default: Date.now
  },
  settledAt: {
    type: Date,
    default: null
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  isActive: {
    type: Boolean,
    default: true
  },
  // Soft delete (nothing is ever removed from the collection)
  deletedAt: { type: Date },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  deleteReason: { type: String, trim: true, maxlength: 200 },
  // Set when a superadmin settles the expense in a settlement batch. Rows with settledAt but no settlementId were
  // settled by the old automatic job and are treated as legacy-settled.
  settlementId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExpenseSettlement' },
  settledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  // Housekeeping for the superadmin's list only: a settled expense can be hidden once it no longer needs attention.
  // Hiding changes nothing else: it stays settled, active, in its batch, in budgets, in the Finance report and in the
  // employee's own list. Reopening the expense or its batch clears these fields.
  hiddenAt: { type: Date, default: null },
  hiddenBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  hideReason: { type: String, trim: true, maxlength: 300 },
  // Last reopen (superadmin correction of a settled expense)
  reopenedAt: { type: Date },
  reopenedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reopenReason: { type: String, trim: true, maxlength: 300 }
}, {
  timestamps: true
});

expenseSchema.index({ isActive: 1, date: -1 });
expenseSchema.index({ category: 1, isActive: 1, date: 1 });
expenseSchema.index({ paidBy: 1, date: -1 });
expenseSchema.index({ settledAt: 1 });
expenseSchema.index({ settlementId: 1 });
expenseSchema.index({ hiddenAt: 1 });

module.exports = mongoose.model('Expense', expenseSchema);

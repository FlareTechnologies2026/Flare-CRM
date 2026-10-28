const mongoose = require('mongoose');

// One settlement batch: a superadmin confirmed that the outstanding expenses of a period were paid. Expenses are only
// marked settled (settledAt / settlementId), never deleted. The unique token makes a repeated request harmless.
const notificationSchema = new mongoose.Schema({
  status: { type: String, enum: ['pending', 'sending', 'sent', 'failed', 'skipped'], default: 'pending' },
  attempts: { type: Number, default: 0 },
  claimedAt: { type: Date },
  sentAt: { type: Date },
  lastError: { type: String, maxlength: 300 } // the provider's message; never personal data
}, { _id: false });

const entrySchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  total: { type: Number, required: true },
  count: { type: Number, required: true },
  expenseIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Expense' }],
  categoryTotals: [{ _id: false, category: String, total: Number, count: Number }],
  notification: { type: notificationSchema, default: () => ({}) }
}, { _id: false });

const expenseSettlementSchema = new mongoose.Schema({
  reference: { type: String, required: true, unique: true },
  token: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  periodStartKey: { type: String, required: true },
  periodEndKey: { type: String, required: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  status: { type: String, enum: ['processing', 'completed', 'failed', 'reopened'], required: true },
  settledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  settledAt: { type: Date, required: true },
  paymentAttested: { type: Boolean, default: false },
  grandTotal: { type: Number, default: 0 },
  expenseCount: { type: Number, default: 0 },
  entries: [entrySchema],
  error: { type: String, maxlength: 300 },
  reopenedAt: { type: Date },
  reopenedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reopenReason: { type: String, maxlength: 300 },
  // Single-expense corrections after the batch completed
  reopens: [{ _id: false, expense: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense' }, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: Date, reason: String }]
}, { timestamps: true });

expenseSettlementSchema.index({ settledAt: -1 });
expenseSettlementSchema.index({ status: 1 });

module.exports = mongoose.model('ExpenseSettlement', expenseSettlementSchema);

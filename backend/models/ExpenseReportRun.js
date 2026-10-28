const mongoose = require('mongoose');

// One row per Finance report period (e.g. '2026-10-16_2026-10-31'). The unique key is what makes a second run safe: a sender
// must claim the row (insert, or retake a failed / stale one) before it sends. Modelled on DigestRun.
const expenseReportRunSchema = new mongoose.Schema({
  periodKey: { type: String, required: true, unique: true },
  periodStartKey: { type: String, required: true },
  periodEndKey: { type: String, required: true },
  status: { type: String, enum: ['sending', 'sent', 'failed'], required: true },
  attempts: { type: Number, default: 0 },
  claimedAt: { type: Date, default: Date.now },
  sentAt: { type: Date },
  expenseCount: { type: Number },
  grandTotal: { type: Number },
  error: { type: String, maxlength: 300 } // the provider's message; never personal data
}, { timestamps: true });

module.exports = mongoose.model('ExpenseReportRun', expenseReportRunSchema);

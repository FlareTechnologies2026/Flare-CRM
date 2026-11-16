const mongoose = require('mongoose');

// Credits to a person's shared leave bank. Append-only: app code only ever inserts rows here (never updates or deletes).
// Debits are NOT stored: they are always derived from the Leave collection (services/leaveBank.js).
//   accrual    - the monthly credit, created lazily on first need; key `accrual:<userId>:<YYYY-MM>` (legacy bank) or
//                `accrual:<userId>:sick:<YYYY-MM>` (paid sick leave, category 'sick'); rate frozen in `days`
//   opening    - reserved for a starting balance (no endpoint creates it yet)
//   adjustment - superadmin correction, positive or negative, always with a reason
// The unique `key` index is what makes crediting exactly-once under concurrent requests.
const leaveLedgerSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['accrual', 'opening', 'adjustment'], required: true },
  month: { type: String, match: /^\d{4}-\d{2}$/, required: true },
  days: { type: Number, required: true },
  // 'sick' for the monthly-resetting paid sick balance. Absent means a legacy shared-bank row (never backfilled).
  category: { type: String, enum: ['sick'] },
  key: { type: String, required: true },
  reason: { type: String, trim: true, maxlength: 500 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: { createdAt: true, updatedAt: false } });

leaveLedgerSchema.index({ key: 1 }, { unique: true });
leaveLedgerSchema.index({ user: 1, month: 1 });

module.exports = mongoose.model('LeaveLedger', leaveLedgerSchema);

const mongoose = require('mongoose');

// The single leave policy document (_id 'leave'). Only the superadmin-only policy route writes it; every field is optional
// because services/leaves.js falls back to its code defaults for anything missing or invalid.
const leavePolicySchema = new mongoose.Schema({
  _id: { type: String },
  regularAllowanceDays: { type: Number },
  regularPendingExpiryHours: { type: Number },
  ceoRecipient: { type: String, lowercase: true, trim: true },
  // 'YYYY-MM'. While unset the old per-month cap applies; once set, the cumulative leave bank governs (services/leaveBank.js).
  bankStartMonth: { type: String, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
  // 'YYYY-MM'. From this month on, paid sick leave (resets monthly) and unpaid leave replace the shared bank. Needs bankStartMonth.
  categoryRulesStartMonth: { type: String, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
  sickMonthlyDays: { type: Number },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('LeavePolicy', leavePolicySchema);

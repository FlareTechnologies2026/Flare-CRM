const mongoose = require('mongoose');

// The single leave policy document (_id 'leave'). Only the superadmin-only policy route writes it; every field is optional
// because services/leaves.js falls back to its code defaults for anything missing or invalid.
const leavePolicySchema = new mongoose.Schema({
  _id: { type: String },
  regularAllowanceDays: { type: Number },
  regularPendingExpiryHours: { type: Number },
  ceoRecipient: { type: String, lowercase: true, trim: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('LeavePolicy', leavePolicySchema);

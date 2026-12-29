const mongoose = require('mongoose');

const TYPES = ['wfh', 'correction'];
const STATUSES = ['Pending', 'Approved', 'Rejected', 'Cancelled'];
const HISTORY_ACTIONS = ['submitted', 'approved', 'rejected', 'cancelled'];

// Written only by services/attendanceRequests.js; no route accepts it.
const historySchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  action: { type: String, enum: HISTORY_ACTIONS, required: true },
  comment: { type: String, maxlength: 500 }
}, { _id: false });

// A request to work from home on one date, or to correct the check-in and/or check-out of one date.
const attendanceRequestSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: TYPES, required: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // IST date key
  // Corrections only: the proposed times, always on `date` in IST
  checkInAt: { type: Date },
  checkOutAt: { type: Date },
  reason: { type: String, required: true, trim: true, minlength: 10, maxlength: 500 },
  status: { type: String, enum: STATUSES, default: 'Pending' },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: { type: Date },
  reviewComment: { type: String, trim: true, maxlength: 500 },
  history: { type: [historySchema], default: undefined }
}, { timestamps: true });

// One open request of each type per person and date, even when two are sent at once
attendanceRequestSchema.index({ user: 1, date: 1, type: 1 }, { unique: true, partialFilterExpression: { status: 'Pending' } });
attendanceRequestSchema.index({ status: 1, createdAt: 1 });
attendanceRequestSchema.index({ user: 1, createdAt: -1 });

const AttendanceRequest = mongoose.model('AttendanceRequest', attendanceRequestSchema);
AttendanceRequest.TYPES = TYPES;
AttendanceRequest.STATUSES = STATUSES;
module.exports = AttendanceRequest;

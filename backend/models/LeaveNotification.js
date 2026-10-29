const mongoose = require('mongoose');

// One row per email a leave event should send. The unique key is what makes retries and double clicks safe: a sender
// claims its row (pending/failed/stale -> sending) before sending and marks it sent only after the email service
// reports success. Rows hold no email body, only who/what/state.
const EVENTS = ['submitted', 'approved', 'rejected', 'cancelled', 'admin_cancelled', 'expired'];
const AUDIENCES = ['applicant', 'reviewer', 'ceo'];

const leaveNotificationSchema = new mongoose.Schema({
  leave: { type: mongoose.Schema.Types.ObjectId, ref: 'Leave', required: true },
  event: { type: String, enum: EVENTS, required: true },
  audience: { type: String, enum: AUDIENCES, required: true },
  recipientEmail: { type: String, required: true, lowercase: true, trim: true },
  recipientUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['pending', 'sending', 'sent', 'failed'], default: 'pending' },
  attempts: { type: Number, default: 0 },
  claimedAt: { type: Date },
  sentAt: { type: Date },
  error: { type: String, maxlength: 300 } // the provider's message; never personal data
}, { timestamps: true });

leaveNotificationSchema.index({ leave: 1, event: 1, recipientEmail: 1 }, { unique: true });
leaveNotificationSchema.index({ status: 1, updatedAt: 1 });

const LeaveNotification = mongoose.model('LeaveNotification', leaveNotificationSchema);
LeaveNotification.EVENTS = EVENTS;
module.exports = LeaveNotification;

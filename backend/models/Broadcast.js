const mongoose = require('mongoose');

const BROADCAST_STATUSES = ['draft', 'scheduled', 'sending', 'sent', 'failed'];

const attachmentMetaSchema = new mongoose.Schema({
  filename: { type: String, required: true, maxlength: 100 },
  contentType: { type: String, required: true },
  size: { type: Number, required: true }
}, { _id: true });

const broadcastSchema = new mongoose.Schema({
  subject: { type: String, required: true, trim: true, maxlength: 300 },
  preview: { type: String, required: true, trim: true, maxlength: 300 },
  // Sanitised HTML — the single source of truth for what gets sent.
  content: { type: String, required: true },
  // Metadata only; the bytes live in BroadcastAttachment (same _id).
  attachments: { type: [attachmentMetaSchema], default: [] },
  status: { type: String, enum: BROADCAST_STATUSES, default: 'draft' },
  scheduledAt: { type: Date, default: null },
  startedAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  // Snapshotted at send time so history stays accurate if the sender config changes.
  fromEmail: { type: String },
  // Lease: a worker owns this broadcast until this time. Null/expired = claimable.
  lockedUntil: { type: Date, default: null },
  audienceSnapshotAt: { type: Date, default: null },
  recipientCount: { type: Number, default: 0 },
  sentCount: { type: Number, default: 0 },
  failedCount: { type: Number, default: 0 },
  transientFailures: { type: Number, default: 0 },
  lastError: { type: String, default: null, maxlength: 500 }
}, { timestamps: true });

// What the scheduler scans: due scheduled broadcasts and resumable "sending" ones.
broadcastSchema.index({ status: 1, scheduledAt: 1 });
broadcastSchema.index({ createdAt: -1 });

const Broadcast = mongoose.model('Broadcast', broadcastSchema);
Broadcast.BROADCAST_STATUSES = BROADCAST_STATUSES;

module.exports = Broadcast;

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
  // Chosen in the wizard (one of BROADCAST_SENDERS, re-checked at send time). Broadcasts created before the
  // sender could be chosen have none and use the configured default sender.
  senderEmail: { type: String },
  // What was actually used, recorded when sending starts so history stays accurate.
  fromEmail: { type: String },
  // 'selected' = the explicit recipients below. 'all_leads' = broadcasts created before recipients could be
  // chosen, which went to every active lead; kept so those records still mean what they always meant.
  audienceMode: { type: String, enum: ['selected', 'all_leads'], default: 'all_leads' },
  audience: {
    manualEmails: { type: [String], default: [] },
    leadIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    investorIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    // People imported from a CSV file (name + email). They never become CRM records.
    importedContacts: {
      type: [new mongoose.Schema({ email: { type: String, required: true }, name: { type: String, default: '' } }, { _id: false })],
      default: []
    }
  },
  // Counts computed when the selection was last saved (the real audience is frozen when sending starts).
  audienceSummary: {
    manual: { type: Number, default: 0 },
    leads: { type: Number, default: 0 },
    investors: { type: Number, default: 0 },
    imported: { type: Number, default: 0 },
    unique: { type: Number, default: 0 }
  },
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
// "Which scheduled broadcasts include this contact?" (contact history shows them as Scheduled)
broadcastSchema.index({ 'audience.leadIds': 1 });
broadcastSchema.index({ 'audience.investorIds': 1 });

const Broadcast = mongoose.model('Broadcast', broadcastSchema);
Broadcast.BROADCAST_STATUSES = BROADCAST_STATUSES;

module.exports = Broadcast;

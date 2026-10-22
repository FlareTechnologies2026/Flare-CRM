const mongoose = require('mongoose');

// One row per daily lead email: the CEO summary, and one digest per owner. The unique index is what makes a second
// run on the same day safe: a sender must claim its row (insert, or retake a failed / stale one) before it sends.
const digestRunSchema = new mongoose.Schema({
  kind: { type: String, enum: ['ceo_summary', 'owner_digest'], required: true },
  dateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // the IST calendar day
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // owner digests only
  status: { type: String, enum: ['sending', 'sent', 'failed'], required: true },
  claimedAt: { type: Date, default: Date.now },
  sentAt: { type: Date },
  error: { type: String, maxlength: 300 } // the provider's message; never personal data
}, { timestamps: true });

digestRunSchema.index({ kind: 1, dateKey: 1, user: 1 }, { unique: true });

module.exports = mongoose.model('DigestRun', digestRunSchema);

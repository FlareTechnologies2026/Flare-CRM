const mongoose = require('mongoose');

// One row per recipient per broadcast: the audience snapshot and the per-recipient audit trail.
const broadcastDeliverySchema = new mongoose.Schema({
  broadcast: { type: mongoose.Schema.Types.ObjectId, ref: 'Broadcast', required: true },
  lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
  investor: { type: mongoose.Schema.Types.ObjectId, ref: 'Investor' },
  // Where the address came from (the first source that supplied it; an address is only ever sent once).
  source: { type: String, enum: ['lead', 'investor', 'manual'] },
  email: { type: String, required: true, lowercase: true, trim: true },
  firstName: { type: String, trim: true },
  status: { type: String, enum: ['pending', 'sent', 'failed'], default: 'pending' },
  error: { type: String, default: null, maxlength: 500 },
  providerId: { type: String, default: null },
  attemptedAt: { type: Date, default: null }
}, { timestamps: true });

// One delivery per address per broadcast: this is the duplicate-send guard.
broadcastDeliverySchema.index({ broadcast: 1, email: 1 }, { unique: true });
broadcastDeliverySchema.index({ broadcast: 1, status: 1, _id: 1 });

module.exports = mongoose.model('BroadcastDelivery', broadcastDeliverySchema);

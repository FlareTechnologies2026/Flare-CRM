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
  attemptedAt: { type: Date, default: null },
  // What the email provider has CONFIRMED after accepting the message (from its webhooks). Null until a confirmation
  // arrives: `status: 'sent'` only means "accepted for sending", never "reached the inbox".
  deliveryStatus: { type: String, enum: ['delayed', 'delivered', 'bounced', 'complained'], default: null },
  deliveredAt: { type: Date, default: null },
  // Provider events received for this email, de-duplicated by the provider's event id (webhooks are re-sent).
  events: {
    type: [{
      _id: false,
      eventId: { type: String, required: true },
      type: { type: String, required: true },
      at: { type: Date, required: true },
      detail: { type: String, maxlength: 300 }
    }],
    default: []
  }
}, { timestamps: true });

// One delivery per address per broadcast: this is the duplicate-send guard.
broadcastDeliverySchema.index({ broadcast: 1, email: 1 }, { unique: true });
broadcastDeliverySchema.index({ broadcast: 1, status: 1, _id: 1 });
// Contact history: a contact's emails, newest first (only rows that belong to a Lead / an Investor are indexed)
broadcastDeliverySchema.index({ lead: 1, createdAt: -1 }, { partialFilterExpression: { lead: { $exists: true } } });
broadcastDeliverySchema.index({ investor: 1, createdAt: -1 }, { partialFilterExpression: { investor: { $exists: true } } });
// Webhook lookup by the provider's message id
broadcastDeliverySchema.index({ providerId: 1 }, { partialFilterExpression: { providerId: { $type: 'string' } } });

module.exports = mongoose.model('BroadcastDelivery', broadcastDeliverySchema);

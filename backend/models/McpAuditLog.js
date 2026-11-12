const mongoose = require('mongoose');

// One row per request that reaches the MCP door, including refusals. Never holds request bodies, keys or tokens.
const schema = new mongoose.Schema({
  credential: { type: mongoose.Schema.Types.ObjectId, ref: 'McpCredential', index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  keyPrefix: { type: String, maxlength: 8 },
  event: { type: String, required: true, enum: ['token_issued', 'token_refused', 'request', 'denied', 'rate_limited', 'disabled'] },
  method: String,
  path: { type: String, maxlength: 300 }, // path only, no query string
  status: Number,
  reason: String,
  ip: String,
  durationMs: Number
}, { timestamps: { createdAt: true, updatedAt: false } });

schema.index({ createdAt: -1 });
schema.index({ user: 1, createdAt: -1 });
// Keep a year of history.
schema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 24 * 3600 });

schema.statics.record = async function (data) {
  try { await this.create(data); } catch (e) { console.error('MCP audit error:', e.message); }
};

module.exports = mongoose.model('McpAuditLog', schema);

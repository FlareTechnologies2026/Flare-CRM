const mongoose = require('mongoose');

// One row per issued MCP key. Only the SHA-256 hash of the key is stored; the key is shown once on creation.
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  label: { type: String, required: true, trim: true, maxlength: 80 },
  prefix: { type: String, required: true, unique: true, match: /^[a-f0-9]{8}$/ },
  keyHash: { type: String, required: true, select: false },
  scopes: { type: [String], default: ['core'], enum: ['core', 'investors', 'agreements', 'files', 'exports'] },
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  lastUsedAt: { type: Date },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

schema.methods.isUsable = function (now = new Date()) {
  return !this.revokedAt && this.expiresAt > now;
};

module.exports = mongoose.model('McpCredential', schema);

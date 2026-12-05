const mongoose = require('mongoose');

// One row per KPI reminder email: an owner's daily nudge (KPIs due soon, stale or off track) or a manager's weekly
// digest. The unique {kind, dateKey, user} index makes a repeated run on the same day safe: the sender must claim the
// row first (insert, or retake a failed / stale one). `items` are the reasons the email carried (e.g.
// 'due:<assignment>:2026-11'); once an email is sent its items are never sent to that person again.
const kpiNoticeSchema = new mongoose.Schema({
  kind: { type: String, enum: ['owner_nudge', 'manager_digest'], required: true },
  dateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // the IST calendar day
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  items: { type: [String], default: [] },
  status: { type: String, enum: ['sending', 'sent', 'failed'], required: true },
  claimedAt: { type: Date, default: Date.now },
  sentAt: { type: Date },
  error: { type: String, maxlength: 300 } // the provider's message; never personal data
}, { timestamps: true });

kpiNoticeSchema.index({ kind: 1, dateKey: 1, user: 1 }, { unique: true });
kpiNoticeSchema.index({ user: 1, status: 1, items: 1 });

module.exports = mongoose.model('KpiNotice', kpiNoticeSchema);

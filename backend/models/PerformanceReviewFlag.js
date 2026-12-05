const mongoose = require('mongoose');

const { Schema } = mongoose;

// A recommendation that someone's sustained leaderboard results deserve a raise or promotion review. Raised by the
// monthly job from frozen standings (services/kpi/reviewFlags.js); it never decides anything by itself. A person with
// `kpis.review` records the decision. One flag per person, type and the month that completed the streak.
const evidenceSchema = new Schema({
  monthKey: { type: String, required: true },
  label: { type: String },
  rank: { type: Number, default: null },
  score: { type: Number, default: null },
  totalRanked: { type: Number, default: 0 }
}, { _id: false });

const historySchema = new Schema({
  status: { type: String, required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true },
  note: { type: String, maxlength: 500 }
}, { _id: false });

const performanceReviewFlagSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: ['raise', 'promotion'], required: true },
  monthKey: { type: String, required: true },   // the frozen month that completed the streak
  criterion: { type: String, required: true },  // the rule, in words, as it was when the flag was raised
  evidence: { type: [evidenceSchema], default: [] },
  status: { type: String, enum: ['open', 'deferred', 'approved', 'declined'], default: 'open' },
  decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
  note: { type: String, maxlength: 500, default: null },
  history: { type: [historySchema], default: [] }
}, { timestamps: true });

performanceReviewFlagSchema.index({ user: 1, type: 1, monthKey: 1 }, { unique: true });
performanceReviewFlagSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('PerformanceReviewFlag', performanceReviewFlagSchema);

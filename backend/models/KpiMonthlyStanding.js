const mongoose = require('mongoose');

const { Schema } = mongoose;

// The leaderboard of one finished month, frozen by the monthly job once updates for that month are closed. One row per
// month (unique monthKey), so freezing twice changes nothing. The live leaderboard is computed on read and never stored;
// this snapshot is what review flags and monthly reports use, so they don't change when someone edits history later.
const kpiPointsSchema = new Schema({
  assignment: { type: Schema.Types.ObjectId, ref: 'KpiAssignment' },
  definition: { type: Schema.Types.ObjectId, ref: 'KpiDefinition' },
  name: { type: String },
  unit: { type: String },
  direction: { type: String },
  frequency: { type: String },
  points: { type: Number, default: null },
  periodsScored: { type: Number, default: 0 },
  periods: { type: Number, default: 0 },
  status: { type: String, default: null },
  actual: { type: Number, default: null },
  target: { type: Number, default: null }
}, { _id: false });

const standingRowSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  firstName: { type: String },
  lastName: { type: String },
  jobRole: { type: String, default: null },
  score: { type: Number, default: null },
  kpisScored: { type: Number, default: 0 },
  kpisTotal: { type: Number, default: 0 },
  rank: { type: Number, default: null },
  eligible: { type: Boolean, default: false },
  reason: { type: String, default: null },
  kpis: { type: [kpiPointsSchema], default: [] }
}, { _id: false });

const kpiMonthlyStandingSchema = new Schema({
  monthKey: { type: String, required: true, unique: true }, // '2026-11' (IST calendar month)
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },                // exclusive
  frozenAt: { type: Date, required: true },
  minScoredKpis: { type: Number, required: true },
  pointsCap: { type: Number, required: true },
  rows: { type: [standingRowSchema], default: [] }
}, { timestamps: true });

module.exports = mongoose.model('KpiMonthlyStanding', kpiMonthlyStandingSchema);

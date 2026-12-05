const mongoose = require('mongoose');

const { Schema } = mongoose;

// One assignment's outcome for one reporting period. Open auto results are computed live on every read (the stored
// `actual` is informational); closed results are frozen, including the target that applied.
const entrySchema = new Schema({
  value: { type: Number, required: true },
  note: { type: String, trim: true, maxlength: 300 },
  enteredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  enteredAt: { type: Date, required: true },
  late: { type: Boolean, default: false }
}, { _id: false });

const kpiPeriodResultSchema = new Schema({
  assignment: { type: Schema.Types.ObjectId, ref: 'KpiAssignment', required: true },
  definition: { type: Schema.Types.ObjectId, ref: 'KpiDefinition', required: true },
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  frequency: { type: String, required: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },       // exclusive
  effectiveStart: { type: Date, required: true },  // max(periodStart, assignment.startedAt)
  target: { type: Number, default: null },         // snapshot; only changed while open
  tolerancePct: { type: Number },                  // snapshot; only changed while open
  state: { type: String, enum: ['open', 'closed'], default: 'open' },
  actual: { type: Number, default: null },
  detail: { type: Schema.Types.Mixed },
  status: { type: String, default: null },
  explanation: { type: String, default: null },
  computedAt: { type: Date },
  closedAt: { type: Date },
  lastUpdatedAt: { type: Date },
  lastUpdatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  entries: { type: [entrySchema], default: [] },
  // A short "what happened / next step" note on a period that ended below target (services/kpi/retrospectives.js)
  retrospective: {
    type: new Schema({
      text: { type: String, trim: true, maxlength: 500, required: true },
      by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
      at: { type: Date, required: true }
    }, { _id: false }),
    default: null
  }
}, { timestamps: true, minimize: false });

kpiPeriodResultSchema.index({ assignment: 1, periodStart: 1 }, { unique: true });
kpiPeriodResultSchema.index({ owner: 1, periodStart: 1 });
kpiPeriodResultSchema.index({ definition: 1, periodStart: 1 });
kpiPeriodResultSchema.index({ state: 1, periodEnd: 1 });
kpiPeriodResultSchema.index({ frequency: 1, periodStart: 1 }); // ranged reads across owners (Team / Reports) and historyStart

module.exports = mongoose.model('KpiPeriodResult', kpiPeriodResultSchema);

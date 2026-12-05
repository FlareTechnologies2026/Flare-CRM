const mongoose = require('mongoose');

const { Schema } = mongoose;

// One client KPI's outcome for one period. Open automatic results are calculated live on read; closed ones are frozen
// (value, status and the target that applied) by the daily KPI job. Manual entries are kept with who/when/note.
const entrySchema = new Schema({
  value: { type: Number, required: true },
  note: { type: String, trim: true, maxlength: 300 },
  enteredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  enteredAt: { type: Date, required: true }
}, { _id: false });

const clientKpiResultSchema = new Schema({
  clientKpi: { type: Schema.Types.ObjectId, ref: 'ClientKpi', required: true },
  client: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
  frequency: { type: String, required: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },        // exclusive
  effectiveStart: { type: Date, required: true },   // max(periodStart, when the KPI was created)
  target: { type: Number, default: null },          // snapshot; only changed while open
  tolerancePct: { type: Number, default: 10 },
  state: { type: String, enum: ['open', 'closed'], default: 'open' },
  actual: { type: Number, default: null },
  status: { type: String, default: null },
  explanation: { type: String, default: null },
  lastUpdatedAt: { type: Date, default: null },
  lastUpdatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  closedAt: { type: Date, default: null },
  entries: { type: [entrySchema], default: [] }
}, { timestamps: true, minimize: false });

clientKpiResultSchema.index({ clientKpi: 1, periodStart: 1 }, { unique: true });
clientKpiResultSchema.index({ client: 1, periodStart: 1 });
clientKpiResultSchema.index({ state: 1, periodEnd: 1 });

module.exports = mongoose.model('ClientKpiResult', clientKpiResultSchema);

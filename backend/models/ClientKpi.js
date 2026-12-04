const mongoose = require('mongoose');

const { Schema } = mongoose;

// A KPI agreed for one client (e.g. "90% of tasks delivered on time"), measured per reporting period. Automatic ones are
// calculated from the client's boards (services/clientKpis.js CATALOGUE); manual ones are entered by the account manager
// or someone with clients.edit. How it is measured is fixed once created: archive it and create a new one to change it.
const clientKpiSchema = new Schema({
  client: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  source: { type: String, enum: ['auto', 'manual'], required: true },
  metricKey: { type: String, default: null },
  unit: { type: String, enum: ['count', 'percent', 'currency', 'hours', 'number'], required: true },
  direction: { type: String, enum: ['higher_is_better', 'lower_is_better'], required: true },
  accumulates: { type: Boolean, required: true },
  frequency: { type: String, enum: ['monthly', 'quarterly'], default: 'monthly' },
  target: { type: Number, default: null },
  tolerancePct: { type: Number, min: 0, max: 50, default: 10 },
  isArchived: { type: Boolean, default: false },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

clientKpiSchema.index({ client: 1, isArchived: 1 });

module.exports = mongoose.model('ClientKpi', clientKpiSchema);

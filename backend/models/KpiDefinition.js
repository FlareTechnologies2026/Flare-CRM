const mongoose = require('mongoose');
const { JOB_ROLE_KEYS } = require('../utils/jobRoles');

const { Schema } = mongoose;

// "What is measured and how". Attached to a job role (everyone with that role owns it) or to null (assigned to named people).
// Once any KpiPeriodResult exists, how it is measured is locked: see services/kpi/definitions.js.
const kpiDefinitionSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, required: true, trim: true, maxlength: 300 },
  jobRole: { type: String, enum: [...JOB_ROLE_KEYS, null], default: null },
  frequency: { type: String, enum: ['weekly', 'monthly', 'quarterly'], default: 'monthly' },
  source: { type: String, enum: ['auto', 'manual'], required: true },
  metricKey: { type: String },
  metricParams: { type: Schema.Types.Mixed, default: {} },
  unit: { type: String, enum: ['count', 'percent', 'currency', 'hours', 'number'], required: true },
  direction: { type: String, enum: ['higher_is_better', 'lower_is_better'], required: true },
  accumulates: { type: Boolean, required: true },
  defaultTarget: { type: Number, default: null },
  tolerancePct: { type: Number, min: 0, max: 50, default: 10 },
  isArchived: { type: Boolean, default: false },
  archivedAt: { type: Date },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true, minimize: false });

kpiDefinitionSchema.index({ jobRole: 1, isArchived: 1 });

module.exports = mongoose.model('KpiDefinition', kpiDefinitionSchema);

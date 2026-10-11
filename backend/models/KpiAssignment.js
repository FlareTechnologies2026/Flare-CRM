const mongoose = require('mongoose');

const { Schema } = mongoose;

// "This person owns this KPI, with this target." Exactly one owner. Never hard-deleted: ending one sets isActive=false.
const kpiAssignmentSchema = new Schema({
  definition: { type: Schema.Types.ObjectId, ref: 'KpiDefinition', required: true },
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  target: { type: Number, default: null }, // applies to the open period and future ones; closed periods keep their snapshot
  origin: { type: String, enum: ['role', 'individual'], required: true },
  isActive: { type: Boolean, default: true },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

// One live assignment per person per KPI (history of ended ones is kept)
kpiAssignmentSchema.index({ definition: 1, owner: 1 }, { unique: true, partialFilterExpression: { isActive: true } });
kpiAssignmentSchema.index({ owner: 1, isActive: 1 });

module.exports = mongoose.model('KpiAssignment', kpiAssignmentSchema);

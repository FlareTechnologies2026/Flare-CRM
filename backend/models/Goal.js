const mongoose = require('mongoose');

const { Schema } = mongoose;

// A company or team goal (ideas from Operately's goals and work maps). KPIs are linked to it, so its progress rolls up
// from their results; its owner posts check-ins; a team goal can sit under a company goal (`parent`).
// Managed by people with kpis.manage; the owner checks in and closes it. Everyone signed in can read goals.
const goalSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  level: { type: String, enum: ['company', 'team'], required: true },
  jobRole: { type: String, default: null },               // team goals: a JobRole key (checked by services/goals.js)
  parent: { type: Schema.Types.ObjectId, ref: 'Goal', default: null },
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  kpis: { type: [{ type: Schema.Types.ObjectId, ref: 'KpiDefinition' }], default: [] },
  status: { type: String, enum: ['active', 'achieved', 'missed', 'dropped'], default: 'active' },
  lastCheckIn: {
    type: new Schema({ status: { type: String }, at: { type: Date } }, { _id: false }),
    default: null
  },
  closedAt: { type: Date, default: null },
  closedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  closingNote: { type: String, trim: true, maxlength: 1000, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

goalSchema.index({ status: 1, endDate: 1 });
goalSchema.index({ parent: 1 });
goalSchema.index({ owner: 1, status: 1 });

module.exports = mongoose.model('Goal', goalSchema);

const mongoose = require('mongoose');

const { Schema } = mongoose;

// Something that happened which helps explain KPI history ("Campaign launched", "Two people on leave"), shown as a
// marker on KPI history charts. `definition` null = it applies to every KPI. Managed by people with kpis.manage.
const kpiEventSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 80 },
  date: { type: Date, required: true },
  definition: { type: Schema.Types.ObjectId, ref: 'KpiDefinition', default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

kpiEventSchema.index({ date: 1 });
kpiEventSchema.index({ definition: 1, date: 1 });

module.exports = mongoose.model('KpiEvent', kpiEventSchema);

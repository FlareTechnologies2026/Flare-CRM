const mongoose = require('mongoose');

// A job role: what someone DOES (Project Manager, Graphic Designer, ...). It drives which KPIs a person owns and nothing
// else. It is completely separate from the Role model (the access level), carries no permissions, and never touches
// User.role or authorisation.
//
// Users and KPI definitions store the role's `key` (User.jobRole, KpiDefinition.jobRole), so renaming a job role changes
// only its display name and never requires touching a user or a KPI. The key is therefore immutable.
const jobRoleSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
    immutable: true,
    match: [/^[a-z][a-z0-9_]{1,39}$/, 'Invalid job role key']
  },
  name: {
    type: String,
    required: [true, 'Job role name is required'],
    trim: true,
    maxlength: [40, 'Job role name can be at most 40 characters']
  },
  // lower-cased name, so "designer" and "Designer" count as the same job role
  nameLower: { type: String, required: true, unique: true }
}, { timestamps: true });

jobRoleSchema.pre('validate', function () {
  if (this.name) this.nameLower = this.name.trim().toLowerCase();
});

module.exports = mongoose.model('JobRole', jobRoleSchema);

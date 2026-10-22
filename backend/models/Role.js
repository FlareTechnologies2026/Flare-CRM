const mongoose = require('mongoose');
const { PERMISSIONS, withoutRetired } = require('../utils/permissions');

// A role (the "Access Level" in the UI). It is a named set of default permissions that is applied to a user when they
// are given the role (or when their permissions are reset). Users keep storing the role's `key` in User.role, so
// renaming a role (changing `name`) never touches a user record.
//
// The four built-in roles (superadmin, admin, fte, intern) are `isSystem`: application code refers to them by key, so
// they can't be deleted. superadmin additionally can't be edited at all (it bypasses every permission check).
const roleSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
    immutable: true,
    match: [/^[a-z][a-z0-9_]{1,39}$/, 'Invalid role key']
  },
  name: {
    type: String,
    required: [true, 'Role name is required'],
    trim: true,
    maxlength: [40, 'Role name can be at most 40 characters']
  },
  // lower-cased name, so "Sales" and "sales" count as the same role
  nameLower: { type: String, required: true, unique: true },
  description: {
    type: String,
    trim: true,
    default: '',
    maxlength: [200, 'Description can be at most 200 characters']
  },
  permissions: [{ type: String, enum: PERMISSIONS }],
  isSystem: { type: Boolean, default: false }
}, { timestamps: true });

roleSchema.pre('validate', function () {
  if (this.name) this.nameLower = this.name.trim().toLowerCase();
  if (this.isModified('permissions')) this.permissions = withoutRetired(this.permissions);
});

module.exports = mongoose.model('Role', roleSchema);

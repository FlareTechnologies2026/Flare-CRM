const mongoose = require('mongoose');

// A day the superadmin has declared as work from home, for everyone or for some people. Removed softly, with a reason.
const wfhDeclarationSchema = new mongoose.Schema({
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // IST date key
  scope: { type: String, enum: ['all', 'users'], required: true },
  users: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined }, // scope 'users' only
  reason: { type: String, required: true, trim: true, maxlength: 500 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  isActive: { type: Boolean, default: true },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  deletedAt: { type: Date },
  deleteReason: { type: String, trim: true, maxlength: 500 }
}, { timestamps: true });

wfhDeclarationSchema.index({ date: 1, isActive: 1 });
// At most one live declaration for everyone on a date
wfhDeclarationSchema.index({ date: 1, scope: 1 }, { unique: true, partialFilterExpression: { scope: 'all', isActive: true } });

module.exports = mongoose.model('WfhDeclaration', wfhDeclarationSchema);

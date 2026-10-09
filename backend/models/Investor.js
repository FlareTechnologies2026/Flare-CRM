const mongoose = require('mongoose');

const INVESTOR_TYPES = ['angel', 'venture_capital', 'private_equity', 'family_office', 'corporate', 'other'];
const INVESTOR_STATUSES = ['prospect', 'contacted', 'interested', 'committed', 'passed'];

// An investor is a different thing from a sales lead (no pipeline stage, score, quotes or client conversion),
// so it has its own collection. It shares the individual/company dimension with Lead: `entityType`.
const activitySchema = new mongoose.Schema({
  type: { type: String, enum: ['note', 'call', 'email', 'meeting'], required: true },
  description: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

const isCompanyEntity = function() { return this.entityType === 'company'; };

const investorSchema = new mongoose.Schema({
  entityType: { type: String, enum: ['individual', 'company'], default: 'individual' },

  // Individual: a person (optionally at a firm). Company: just the firm — `company` is its name.
  firstName: { type: String, trim: true, maxlength: 50, required: [function() { return !isCompanyEntity.call(this); }, 'First name is required'] },
  lastName: { type: String, trim: true, maxlength: 50, required: [function() { return !isCompanyEntity.call(this); }, 'Last name is required'] },
  company: { type: String, trim: true, maxlength: 200, required: [function() { return isCompanyEntity.call(this); }, 'Company name is required'] },
  jobTitle: { type: String, trim: true },

  // The address broadcasts are sent to
  email: { type: String, required: [true, 'Email is required'], lowercase: true, trim: true },
  phone: { type: String, trim: true },
  website: { type: String, trim: true },

  investorType: { type: String, enum: INVESTOR_TYPES, default: 'other' },
  status: { type: String, enum: INVESTOR_STATUSES, default: 'prospect' },
  investmentFocus: { type: String, trim: true, maxlength: 200 },
  ticketSize: {
    min: { type: Number, min: 0 },
    max: { type: Number, min: 0 },
    currency: { type: String, default: 'USD' }
  },
  source: { type: String, trim: true, maxlength: 100 },

  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  notes: { type: String, trim: true, maxlength: 5000 },
  tags: [{ type: String, trim: true, maxlength: 40 }],
  activities: [activitySchema],
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

investorSchema.virtual('fullName').get(function() {
  return `${this.firstName || ''} ${this.lastName || ''}`.trim() || this.company;
});

investorSchema.index({ isActive: 1, entityType: 1, createdAt: -1 });
investorSchema.index({ email: 1 });

const Investor = mongoose.model('Investor', investorSchema);
Investor.INVESTOR_TYPES = INVESTOR_TYPES;
Investor.INVESTOR_STATUSES = INVESTOR_STATUSES;

module.exports = Investor;

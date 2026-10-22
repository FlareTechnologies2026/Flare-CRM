const mongoose = require('mongoose');
const documentationSchema = require('./documentationSchema');
const { STAGE_VALUES, normalizeStage } = require('../utils/leadStages');
const { DATE_KEY_RE } = require('../utils/istDate');
const { scoreLead } = require('../utils/leadScore');
const { phoneKey, linkedinKey } = require('../utils/leadKeys');

const activitySchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['note', 'call', 'email', 'whatsapp', 'meeting', 'status_change', 'assignment', 'lead_created', 'proposal', 'follow_up', 'duplicate_dismissed'],
    required: true
  },
  description: {
    type: String,
    required: true
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed
  },
  // When it actually happened (may be backdated, never in the future). createdAt records when it was logged.
  occurredAt: {
    type: Date,
    default: Date.now
  },
  subject: { type: String, trim: true, maxlength: 200 },
  link: {
    type: String,
    trim: true,
    maxlength: 2000,
    validate: { validator: (v) => !v || /^https?:\/\/\S+$/i.test(v), message: 'Link must be a valid http(s) URL' }
  }
}, {
  timestamps: true
});

const { LEAD_CATEGORIES } = require('../utils/leadCategories');

const LOST_REASON_CODES = ['price_too_high', 'chose_competitor', 'no_response', 'not_a_fit', 'budget_or_timing', 'in_house', 'other'];

const isCompanyEntity = function() { return this.entityType === 'company'; };

const leadSchema = new mongoose.Schema({
  // 'individual' (default — also what every record created before this field existed is) or 'company'.
  // A company lead is an organisation with no person's name: firstName/lastName stay blank and
  // `company` is its name. Independent of whether the record is a lead or an investor.
  entityType: {
    type: String,
    enum: ['individual', 'company'],
    default: 'individual'
  },

  // Which broadcasts this lead is eligible for. Required by the API when a lead is created; absent on leads that
  // predate the field ("needs categorization"). Deliberately has no default: nothing is guessed.
  category: {
    type: String,
    enum: LEAD_CATEGORIES
  },

  // Contact Information
  firstName: {
    type: String,
    required: [function() { return !isCompanyEntity.call(this); }, 'First name is required'],
    trim: true
  },
  lastName: {
    type: String,
    required: [function() { return !isCompanyEntity.call(this); }, 'Last name is required'],
    trim: true
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    lowercase: true,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Please provide a valid email']
  },
  phone: {
    type: String,
    trim: true
  },
  linkedinUrl: {
    type: String,
    trim: true,
    maxlength: 300
  },
  jobTitle: {
    type: String,
    trim: true
  },

  // Company Information
  company: {
    type: String,
    required: [true, 'Company name is required'],
    trim: true
  },
  companySize: {
    type: String,
    enum: ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'],
  },
  industry: {
    type: String,
    trim: true
  },
  website: {
    type: String,
    trim: true
  },

  // Lead Details
  source: {
    type: String,
    enum: ['website', 'referral', 'linkedin', 'cold_call', 'cold_email', 'whatsapp', 'conference', 'advertisement', 'partner', 'other'],
    default: 'website'
  },
  sourceDetails: {
    type: String,
    trim: true
  },
  stage: {
    type: String,
    enum: STAGE_VALUES,
    default: 'new'
  },
  // One entry per stage change (older records may hold duplicates and legacy stage names: reads normalize, never rewrite).
  stageHistory: [{
    stage: String,
    changedAt: { type: Date, default: Date.now },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reasonCode: String,
    note: String
  }],

  // Lead Scoring
  score: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  scoreBreakdown: {
    budget: { type: Number, default: 0 },
    authority: { type: Number, default: 0 },
    need: { type: Number, default: 0 },
    timeline: { type: Number, default: 0 }
  },

  // Services Interested
  servicesInterested: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Service'
  }],

  // Budget and Timeline
  estimatedBudget: {
    min: { type: Number },
    max: { type: Number },
    currency: { type: String, default: 'USD' }
  },
  expectedTimeline: {
    type: String,
    enum: ['immediate', '1_month', '1_3_months', '3_6_months', '6_12_months', 'not_sure'],
  },

  // Date-only fields: 'YYYY-MM-DD', the calendar date in IST (see utils/istDate.js)
  expectedCloseDate: { type: String, match: [DATE_KEY_RE, 'Expected close date must be a date (YYYY-MM-DD)'] },
  nextFollowUpDate: { type: String, match: [DATE_KEY_RE, 'Next follow-up date must be a date (YYYY-MM-DD)'] },

  // The current proposal (one per lead; a change overwrites it)
  proposal: {
    amount: { type: Number, min: 0 },
    currency: { type: String, enum: ['INR', 'USD'] },
    date: { type: String, match: [DATE_KEY_RE, 'Proposal date must be a date (YYYY-MM-DD)'] }
  },

  // Normalised copies of phone and LinkedIn, kept in step on every save, used to find possible duplicates
  phoneKey: { type: String },
  linkedinKey: { type: String },
  // Leads a person marked "not a duplicate" of this one (evaluated in both directions)
  dismissedDuplicates: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Lead' }],

  // Assignment
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },

  // Requirements
  requirements: {
    type: String,
    trim: true
  },

  // Additional Info
  notes: {
    type: String,
    trim: true
  },
  tags: [{
    type: String,
    trim: true
  }],

  // Status
  priority: {
    type: String,
    enum: ['low', 'medium', 'high', 'urgent'],
    default: 'medium'
  },
  isActive: {
    type: Boolean,
    default: true
  },
  // Legacy free-text reason: kept as is. Shown as "Other" when there is no lostReasonCode.
  lostReason: {
    type: String,
    trim: true
  },
  lostReasonCode: {
    type: String,
    enum: LOST_REASON_CODES
  },
  lostNote: {
    type: String,
    trim: true,
    maxlength: [100, 'The lost note can be at most 100 characters']
  },
  lostAt: {
    type: Date
  },
  wonDate: {
    type: Date
  },

  // Activity Log
  activities: [activitySchema],

  // Documentation and Links (reference links, same as on a client)
  documentation: [documentationSchema],

  // Converted Client Reference
  convertedToClient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client'
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Virtual for full name
leadSchema.virtual('fullName').get(function() {
  // A company lead has no person's name, so the company is its name wherever a lead is shown by name.
  return `${this.firstName || ''} ${this.lastName || ''}`.trim() || this.company;
});

// Index for search
leadSchema.index({
  firstName: 'text',
  lastName: 'text',
  email: 'text',
  company: 'text'
});

leadSchema.index({ isActive: 1, entityType: 1, createdAt: -1 });
leadSchema.index({ email: 1 });
leadSchema.index({ isActive: 1, category: 1, createdAt: -1 });
leadSchema.index({ assignedTo: 1, stage: 1, nextFollowUpDate: 1 });
leadSchema.index({ phoneKey: 1 });
leadSchema.index({ linkedinKey: 1 });

// Records saved before the pipeline revamp may still hold a legacy stage name. Present it under its new name in memory,
// so a later save writes the new name and enum validation passes. $locals.loadedStage lets the save hook tell this
// silent rename from a real stage change.
leadSchema.post('init', function() {
  const current = normalizeStage(this.stage);
  this.$locals.loadedStage = current;
  if (current !== this.stage) this.stage = current;
});

// The single writer of stageHistory: exactly one entry per stage change. Callers pass who made it (and a Lost reason)
// through $locals.stageChange = { by, reasonCode, note }.
leadSchema.pre('save', function(next) {
  const change = this.$locals.stageChange || {};
  const isChange = this.isNew ? true : this.isModified('stage') && this.stage !== this.$locals.loadedStage;
  if (isChange) {
    this.stageHistory.push({
      stage: this.stage,
      changedAt: new Date(),
      changedBy: change.by,
      reasonCode: change.reasonCode,
      note: change.note
    });
  }
  this.$locals.stageChange = undefined;
  next();
});

// Duplicate-detection keys follow the phone and LinkedIn values, whichever path saved the lead
leadSchema.pre('save', function(next) {
  this.phoneKey = phoneKey(this.phone);
  this.linkedinKey = linkedinKey(this.linkedinUrl);
  next();
});

leadSchema.post('save', function() {
  this.$locals.loadedStage = this.stage;
});

leadSchema.statics.LOST_REASON_CODES = LOST_REASON_CODES;

// Calculate lead score (see utils/leadScore.js). Pass the current USD to INR rate to value a dollar proposal.
leadSchema.methods.calculateScore = function(usdToInr) {
  const { score, breakdown } = scoreLead({
    proposal: this.proposal,
    expectedCloseDate: this.expectedCloseDate,
    jobTitle: this.jobTitle,
    servicesCount: this.servicesInterested?.length
  }, { usdToInr });

  this.score = score;
  this.scoreBreakdown = breakdown;

  return score;
};

module.exports = mongoose.model('Lead', leadSchema);

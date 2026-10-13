const mongoose = require('mongoose');
const documentationSchema = require('./documentationSchema');

const activitySchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['note', 'call', 'email', 'meeting', 'status_change', 'assignment'],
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
  }
}, {
  timestamps: true
});

const { LEAD_CATEGORIES } = require('../utils/leadCategories');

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
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please provide a valid email']
  },
  phone: {
    type: String,
    trim: true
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
    enum: ['website', 'referral', 'linkedin', 'cold_call', 'conference', 'advertisement', 'partner', 'other'],
    default: 'website'
  },
  sourceDetails: {
    type: String,
    trim: true
  },
  stage: {
    type: String,
    enum: ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost'],
    default: 'new'
  },
  stageHistory: [{
    stage: String,
    changedAt: { type: Date, default: Date.now },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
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
  lostReason: {
    type: String,
    trim: true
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

// Pre-save middleware to track stage changes
leadSchema.pre('save', function(next) {
  if (this.isModified('stage') && !this.isNew) {
    this.stageHistory.push({
      stage: this.stage,
      changedAt: new Date()
    });
  }
  next();
});

// Calculate lead score
leadSchema.methods.calculateScore = function() {
  let score = 0;
  const breakdown = { budget: 0, authority: 0, need: 0, timeline: 0 };

  // Budget scoring (25 points max)
  if (this.estimatedBudget?.max) {
    if (this.estimatedBudget.max >= 100000) breakdown.budget = 25;
    else if (this.estimatedBudget.max >= 50000) breakdown.budget = 20;
    else if (this.estimatedBudget.max >= 25000) breakdown.budget = 15;
    else if (this.estimatedBudget.max >= 10000) breakdown.budget = 10;
    else breakdown.budget = 5;
  }

  // Authority scoring based on job title (25 points max)
  const executiveTitles = ['ceo', 'cto', 'cio', 'vp', 'director', 'head', 'chief'];
  if (this.jobTitle) {
    const title = this.jobTitle.toLowerCase();
    if (executiveTitles.some(t => title.includes(t))) breakdown.authority = 25;
    else if (title.includes('manager')) breakdown.authority = 15;
    else breakdown.authority = 10;
  }

  // Need scoring based on services (25 points max)
  if (this.servicesInterested?.length) {
    breakdown.need = Math.min(25, this.servicesInterested.length * 8);
  }

  // Timeline scoring (25 points max)
  const timelineScores = {
    'immediate': 25,
    '1_month': 20,
    '1_3_months': 15,
    '3_6_months': 10,
    '6_12_months': 5,
    'not_sure': 3
  };
  breakdown.timeline = timelineScores[this.expectedTimeline] || 0;

  score = breakdown.budget + breakdown.authority + breakdown.need + breakdown.timeline;

  this.score = score;
  this.scoreBreakdown = breakdown;

  return score;
};

module.exports = mongoose.model('Lead', leadSchema);

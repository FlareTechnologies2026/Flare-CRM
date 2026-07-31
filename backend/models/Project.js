const mongoose = require('mongoose');

const milestoneSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  dueDate: {
    type: Date,
    required: true
  },
  completedDate: {
    type: Date
  },
  status: {
    type: String,
    enum: ['pending', 'in_progress', 'completed', 'delayed'],
    default: 'pending'
  },
  deliverables: [{
    name: { type: String, trim: true },
    status: { type: String, enum: ['pending', 'submitted', 'approved', 'rejected'], default: 'pending' },
    submittedAt: Date,
    approvedAt: Date,
    file: { name: String, path: String }
  }],
  payment: {
    amount: { type: Number, default: 0 },
    percentage: { type: Number, default: 0 },
    invoiced: { type: Boolean, default: false }
  },
  order: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

const teamMemberSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  role: {
    type: String,
    enum: ['project_manager', 'tech_lead', 'developer', 'designer', 'qa', 'devops', 'consultant'],
    required: true
  },
  allocation: {
    type: Number, // Percentage 0-100
    default: 100,
    min: 0,
    max: 100
  },
  startDate: {
    type: Date
  },
  endDate: {
    type: Date
  },
  hourlyRate: {
    type: Number,
    default: 0
  },
  hoursLogged: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

const timeEntrySchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  date: {
    type: Date,
    required: true
  },
  hours: {
    type: Number,
    required: true,
    min: 0.25,
    max: 24
  },
  description: {
    type: String,
    trim: true
  },
  milestone: {
    type: mongoose.Schema.Types.ObjectId
  },
  billable: {
    type: Boolean,
    default: true
  },
  invoiced: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

const budgetItemSchema = new mongoose.Schema({
  category: {
    type: String,
    enum: ['labor', 'software', 'infrastructure', 'travel', 'training', 'other'],
    required: true
  },
  description: {
    type: String,
    trim: true
  },
  estimatedAmount: {
    type: Number,
    required: true
  },
  actualAmount: {
    type: Number,
    default: 0
  }
});

const activitySchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['status_change', 'team_change', 'milestone_update', 'note', 'file_upload', 'time_entry'],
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

const projectSchema = new mongoose.Schema({
  // Basic Information
  name: {
    type: String,
    required: [true, 'Project name is required'],
    trim: true
  },
  code: {
    type: String,
    required: [true, 'Project code is required'],
    unique: true,
    uppercase: true,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },

  // Service Type
  service: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Service',
    required: [true, 'Service type is required']
  },

  // Client
  client: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client',
    required: [true, 'Client is required']
  },

  // Quote Reference
  quote: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Quote'
  },

  // Status
  status: {
    type: String,
    enum: ['planning', 'in_progress', 'on_hold', 'review', 'completed', 'cancelled'],
    default: 'planning'
  },
  statusHistory: [{
    status: String,
    changedAt: { type: Date, default: Date.now },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reason: String
  }],

  // Timeline
  startDate: {
    type: Date,
    required: [true, 'Start date is required']
  },
  estimatedEndDate: {
    type: Date,
    required: [true, 'Estimated end date is required']
  },
  actualEndDate: {
    type: Date
  },

  // Priority
  priority: {
    type: String,
    enum: ['low', 'medium', 'high', 'critical'],
    default: 'medium'
  },

  // Milestones & Deliverables
  milestones: [milestoneSchema],

  // Team
  projectManager: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  team: [teamMemberSchema],

  // Time Tracking
  timeEntries: [timeEntrySchema],

  // Budget
  budget: {
    estimated: {
      type: Number,
      required: [true, 'Estimated budget is required']
    },
    actual: {
      type: Number,
      default: 0
    },
    currency: {
      type: String,
      default: 'USD'
    },
    breakdown: [budgetItemSchema]
  },

  // Billing
  billingType: {
    type: String,
    enum: ['fixed', 'hourly', 'milestone', 'retainer'],
    default: 'fixed'
  },
  hourlyRate: {
    type: Number
  },
  retainerDetails: {
    monthlyHours: Number,
    monthlyRate: Number
  },

  // Documents
  documents: [{
    name: { type: String, trim: true },
    path: { type: String },
    type: { type: String },
    category: { type: String, enum: ['requirement', 'design', 'technical', 'report', 'other'] },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],

  // Activity Log
  activities: [activitySchema],

  // Tags
  tags: [{
    type: String,
    trim: true
  }],

  // Tech Stack
  technologies: [{
    type: String,
    trim: true
  }],

  // Repository
  repository: {
    type: { type: String, enum: ['github', 'gitlab', 'bitbucket', 'other'] },
    url: String
  },

  // Notes
  notes: {
    type: String,
    trim: true
  },

  // Health Metrics
  health: {
    type: String,
    enum: ['on_track', 'at_risk', 'delayed', 'critical'],
    default: 'on_track'
  },

  // Completion
  completionPercentage: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },

  // Settings
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Virtual for total hours logged
projectSchema.virtual('totalHoursLogged').get(function() {
  return this.timeEntries?.reduce((sum, entry) => sum + entry.hours, 0) || 0;
});

// Virtual for billable hours
projectSchema.virtual('billableHours').get(function() {
  return this.timeEntries?.filter(e => e.billable).reduce((sum, entry) => sum + entry.hours, 0) || 0;
});

// Virtual for budget utilization
projectSchema.virtual('budgetUtilization').get(function() {
  if (!this.budget?.estimated || this.budget.estimated === 0) return 0;
  return Math.round((this.budget.actual / this.budget.estimated) * 100);
});

// Index for search
projectSchema.index({
  name: 'text',
  code: 'text',
  description: 'text'
});

// Pre-save middleware
projectSchema.pre('save', function(next) {
  // Track status changes
  if (this.isModified('status') && !this.isNew) {
    this.statusHistory.push({
      status: this.status,
      changedAt: new Date()
    });
  }

  // Calculate completion percentage based on milestones
  if (this.milestones?.length > 0) {
    const completed = this.milestones.filter(m => m.status === 'completed').length;
    this.completionPercentage = Math.round((completed / this.milestones.length) * 100);
  }

  next();
});

// Method to update actual budget
projectSchema.methods.updateActualBudget = function() {
  let actual = 0;

  // Calculate from time entries
  this.timeEntries?.forEach(entry => {
    const teamMember = this.team?.find(tm => tm.user.toString() === entry.user.toString());
    if (teamMember) {
      actual += entry.hours * teamMember.hourlyRate;
    }
  });

  // Add budget breakdown actuals
  this.budget?.breakdown?.forEach(item => {
    actual += item.actualAmount || 0;
  });

  this.budget.actual = actual;
  return actual;
};

// Method to calculate project health
projectSchema.methods.calculateHealth = function() {
  const now = new Date();
  const endDate = new Date(this.estimatedEndDate);
  const startDate = new Date(this.startDate);

  const totalDuration = endDate - startDate;
  const elapsed = now - startDate;
  const timeProgress = (elapsed / totalDuration) * 100;

  const budgetProgress = this.budgetUtilization;
  const completionProgress = this.completionPercentage;

  // Determine health based on progress vs time
  if (completionProgress >= timeProgress - 10 && budgetProgress <= timeProgress + 10) {
    this.health = 'on_track';
  } else if (completionProgress >= timeProgress - 20 && budgetProgress <= timeProgress + 20) {
    this.health = 'at_risk';
  } else if (completionProgress >= timeProgress - 30) {
    this.health = 'delayed';
  } else {
    this.health = 'critical';
  }

  return this.health;
};

module.exports = mongoose.model('Project', projectSchema);

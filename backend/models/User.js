const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { withoutRetired, RETIRED_PERMISSIONS } = require('../utils/permissions');

const userSchema = new mongoose.Schema({
  firstName: {
    type: String,
    required: [true, 'First name is required'],
    trim: true,
    maxLength: [50, 'First name cannot exceed 50 characters']
  },
  lastName: {
    type: String,
    required: [true, 'Last name is required'],
    trim: true,
    maxLength: [50, 'Last name cannot exceed 50 characters']
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please provide a valid email']
  },
  password: {
    type: String,
    required: [true, 'Password is required'],
    minLength: [6, 'Password must be at least 6 characters'],
    select: false
  },
  // The key of a Role (see models/Role.js). Roles are managed in User Management, so this is no longer a fixed enum:
  // the controllers check the key against the Role collection whenever it is set.
  role: {
    type: String,
    default: 'fte'
  },
  permissions: [{
    type: String,
    enum: [
      'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
      'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
      'credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete',
      'boards.view', 'boards.create', 'boards.edit', 'boards.delete',
      'quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete',
      'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete',
      'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete', 'expenses.manage_all',
      'leaves.view', 'leaves.create', 'leaves.manage', 'leaves.override',
      'attendance.view', 'attendance.mark', 'attendance.manage',
      'reports.view', 'reports.export', 'reports.send',
      'team.view', 'team.manage',
      'settings.view', 'settings.manage',
      'users.view', 'users.create', 'users.edit', 'users.delete',
      'broadcasts.view', 'broadcasts.create', 'broadcasts.edit', 'broadcasts.delete', 'broadcasts.send',
      'calendar.view', 'calendar.create', 'calendar.edit', 'calendar.delete',
      'kpis.view_all', 'kpis.manage', 'kpis.review',
      'agreements.view', 'agreements.create', 'agreements.delete'
    ]
  }],
  phone: {
    type: String,
    trim: true
  },
  avatar: {
    type: String,
    default: null
  },
  // What the person does (drives their KPIs). Independent of `role`, which is the access level. It is the key of a JobRole;
  // the list can change at runtime, so controllers check it against the JobRole collection instead of a schema enum.
  jobRole: {
    type: String,
    default: null
  },
  // Where the person works, for attendance: remote people's check-ins are not compared with the office location.
  workMode: {
    type: String,
    enum: ['office', 'remote'],
    default: 'office'
  },
  skills: [{
    type: String,
    trim: true
  }],
  availability: {
    type: String,
    enum: ['available', 'partially_available', 'unavailable'],
    default: 'available'
  },
  hourlyRate: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  },
  starredBoards: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Board' }],
    default: []
  },
  isServiceAccount: {
    type: Boolean,
    default: false
  },
  // KPI reminder and alert emails (services/kpi/reminders.js), including the managers' Monday digest.
  // People turn them off on their Profile page; a missing value means on.
  kpiReminderEmails: {
    type: Boolean,
    default: true
  },
  lastLogin: {
    type: Date
  },
  resetPasswordToken: String,
  resetPasswordExpire: Date
}, {
  timestamps: true,
  toJSON: {
    virtuals: true,
    transform: (doc, ret) => {
      delete ret.password;
      delete ret.resetPasswordToken;
      delete ret.resetPasswordExpire;
      return ret;
    }
  },
  toObject: { virtuals: true }
});

// Virtual for full name
userSchema.virtual('fullName').get(function() {
  return `${this.firstName} ${this.lastName}`;
});

// Permissions of the removed Projects feature may still be stored on old users: drop them instead of failing validation
userSchema.pre('validate', function() {
  if ((this.permissions || []).some((p) => RETIRED_PERMISSIONS.includes(p))) this.permissions = withoutRetired(this.permissions);
});

// Hash password before saving
userSchema.pre('save', async function() {
    if (!this.isModified('password')) {
        return;
    }

    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

// Sign JWT and return
userSchema.methods.getSignedJwtToken = function() {
  return jwt.sign({ id: this._id }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRE
  });
};

// Match password
userSchema.methods.matchPassword = async function(enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

userSchema.index({ jobRole: 1, isActive: 1 });

module.exports = mongoose.model('User', userSchema);

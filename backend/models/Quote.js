const mongoose = require('mongoose');

const lineItemSchema = new mongoose.Schema({
  service: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Service'
  },
  description: {
    type: String,
    required: true,
    trim: true
  },
  quantity: {
    type: Number,
    required: true,
    min: 0
  },
  unit: {
    type: String,
    enum: ['hours', 'days', 'units', 'months', 'project'],
    default: 'hours'
  },
  unitPrice: {
    type: Number,
    required: true,
    min: 0
  },
  discount: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  tax: {
    type: Number,
    default: 0,
    min: 0
  },
  total: {
    type: Number,
    required: true
  }
});

const versionSchema = new mongoose.Schema({
  versionNumber: {
    type: Number,
    required: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  changes: {
    type: String,
    trim: true
  },
  lineItems: [lineItemSchema],
  subtotal: Number,
  discount: Number,
  tax: Number,
  total: Number
});

const signatureSchema = new mongoose.Schema({
  signerName: {
    type: String,
    trim: true
  },
  signerEmail: {
    type: String,
    trim: true
  },
  signedAt: {
    type: Date
  },
  ipAddress: {
    type: String
  },
  signature: {
    type: String // Base64 encoded signature image or signature data
  }
});

const quoteSchema = new mongoose.Schema({
  // Quote Number
  quoteNumber: {
    type: String,
    required: true,
    unique: true
  },

  // Reference
  lead: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Lead'
  },
  client: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client'
  },

  // Quote Details
  title: {
    type: String,
    required: [true, 'Quote title is required'],
    trim: true
  },
  description: {
    type: String,
    trim: true
  },

  // Status
  status: {
    type: String,
    enum: ['draft', 'sent', 'viewed', 'accepted', 'rejected', 'expired', 'revised'],
    default: 'draft'
  },
  statusHistory: [{
    status: String,
    changedAt: { type: Date, default: Date.now },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    notes: String
  }],

  // Version Control
  version: {
    type: Number,
    default: 1
  },
  versions: [versionSchema],

  // Line Items
  lineItems: [lineItemSchema],

  // Pricing Summary
  subtotal: {
    type: Number,
    required: true,
    default: 0
  },
  discountType: {
    type: String,
    enum: ['percentage', 'fixed'],
    default: 'percentage'
  },
  discountValue: {
    type: Number,
    default: 0
  },
  discountAmount: {
    type: Number,
    default: 0
  },
  taxRate: {
    type: Number,
    default: 0
  },
  taxAmount: {
    type: Number,
    default: 0
  },
  totalAmount: {
    type: Number,
    required: true,
    default: 0
  },
  currency: {
    type: String,
    default: 'USD'
  },

  // Validity
  validFrom: {
    type: Date,
    default: Date.now
  },
  validUntil: {
    type: Date,
    required: [true, 'Quote validity date is required']
  },

  // Timeline
  estimatedStartDate: {
    type: Date
  },
  estimatedDuration: {
    value: Number,
    unit: { type: String, enum: ['days', 'weeks', 'months'], default: 'weeks' }
  },

  // Terms & Conditions
  termsAndConditions: {
    type: String,
    trim: true
  },
  paymentTerms: {
    type: String,
    trim: true
  },
  paymentSchedule: [{
    milestone: String,
    percentage: Number,
    amount: Number,
    dueDate: Date
  }],

  // E-Signature
  signatureRequired: {
    type: Boolean,
    default: false
  },
  clientSignature: signatureSchema,

  // Assignment
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },

  // PDF
  pdfPath: {
    type: String
  },

  // Converted Project
  convertedToProject: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project'
  },
  convertedToBoard: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Board'
  },
  convertedAt: {
    type: Date
  },

  // Notes
  internalNotes: {
    type: String,
    trim: true
  },
  clientNotes: {
    type: String,
    trim: true
  },

  // Tracking
  viewedAt: {
    type: Date
  },
  viewCount: {
    type: Number,
    default: 0
  },
  sentAt: {
    type: Date
  },
  acceptedAt: {
    type: Date
  },
  rejectedAt: {
    type: Date
  },
  rejectionReason: {
    type: String,
    trim: true
  },

  // Tags
  tags: [{
    type: String,
    trim: true
  }],

  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Index for search
quoteSchema.index({
  quoteNumber: 'text',
  title: 'text',
  description: 'text'
});

// Pre-save middleware to calculate totals
quoteSchema.pre('validate', function(next)  {
  // Calculate line item totals
  this.lineItems.forEach(item => {
    const baseTotal = item.quantity * item.unitPrice;
    const discountAmount = (baseTotal * item.discount) / 100;
    const afterDiscount = baseTotal - discountAmount;
    const taxAmount = (afterDiscount * item.tax) / 100;
    item.total = afterDiscount + taxAmount;
  });

  // Calculate subtotal
  this.subtotal = this.lineItems.reduce((sum, item) => sum + item.total, 0);

  // Calculate discount amount
  if (this.discountType === 'percentage') {
    this.discountAmount = (this.subtotal * this.discountValue) / 100;
  } else {
    this.discountAmount = this.discountValue;
  }

  // Calculate tax amount (on discounted subtotal)
  const taxableAmount = this.subtotal - this.discountAmount;
  this.taxAmount = (taxableAmount * this.taxRate) / 100;

  // Calculate total
  this.totalAmount = taxableAmount + this.taxAmount;

  // Track status changes
  if (this.isModified('status') && !this.isNew) {
    this.statusHistory.push({
      status: this.status,
      changedAt: new Date()
    });
  }

  next();
});

// Method to create new version
quoteSchema.methods.createVersion = function(userId, changes) {
  const versionData = {
    versionNumber: this.version,
    createdBy: userId,
    changes: changes,
    lineItems: [...this.lineItems],
    subtotal: this.subtotal,
    discount: this.discountAmount,
    tax: this.taxAmount,
    total: this.totalAmount
  };

  this.versions.push(versionData);
  this.version += 1;
  this.status = 'revised';

  return this;
};

// Static method to generate quote number
quoteSchema.statics.generateQuoteNumber = async function() {
  const today = new Date();
  const year = today.getFullYear().toString().slice(-2);
  const month = (today.getMonth() + 1).toString().padStart(2, '0');

  const prefix = `QT${year}${month}`;

  const lastQuote = await this.findOne({
    quoteNumber: new RegExp(`^${prefix}`)
  }).sort({ quoteNumber: -1 });

  let sequence = 1;
  if (lastQuote) {
    const lastSequence = parseInt(lastQuote.quoteNumber.slice(-4));
    sequence = lastSequence + 1;
  }

  return `${prefix}${sequence.toString().padStart(4, '0')}`;
};

module.exports = mongoose.model('Quote', quoteSchema);

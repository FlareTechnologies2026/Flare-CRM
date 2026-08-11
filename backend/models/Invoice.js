const mongoose = require('mongoose');

const lineItemSchema = new mongoose.Schema({
  description: {
    type: String,
    required: true,
    trim: true
  },
  service: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Service'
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

const paymentSchema = new mongoose.Schema({
  amount: {
    type: Number,
    required: true
  },
  method: {
    type: String,
    enum: ['bank_transfer', 'credit_card', 'paypal', 'check', 'cash', 'other'],
    required: true
  },
  transactionId: {
    type: String,
    trim: true
  },
  paidAt: {
    type: Date,
    default: Date.now
  },
  notes: {
    type: String,
    trim: true
  },
  recordedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

const invoiceSchema = new mongoose.Schema({
  // Invoice Number
  invoiceNumber: {
    type: String,
    required: true,
    unique: true
  },

  // References
  client: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client',
    required: [true, 'Client is required']
  },
  project: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project'
  },
  quote: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Quote'
  },

  // Invoice Details
  title: {
    type: String,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },

  // Type
  type: {
    type: String,
    enum: ['standard', 'recurring', 'milestone', 'final'],
    default: 'standard'
  },

  // Recurring Settings
  recurring: {
    isRecurring: { type: Boolean, default: false },
    frequency: { type: String, enum: ['weekly', 'monthly', 'quarterly', 'annually'] },
    nextInvoiceDate: Date,
    endDate: Date,
    lastGeneratedAt: Date,
    parentInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' }
  },

  // Status
  status: {
    type: String,
    enum: ['draft', 'sent', 'viewed', 'paid', 'partially_paid', 'overdue', 'cancelled', 'refunded'],
    default: 'draft'
  },
  statusHistory: [{
    status: String,
    changedAt: { type: Date, default: Date.now },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    notes: String
  }],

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

  // Payments
  payments: [paymentSchema],
  paidAmount: {
    type: Number,
    default: 0
  },
  balanceDue: {
    type: Number,
    default: 0
  },

  // Dates
  issueDate: {
    type: Date,
    default: Date.now
  },
  dueDate: {
    type: Date,
    required: [true, 'Due date is required']
  },
  paidDate: {
    type: Date
  },

  // Billing Information
  billingAddress: {
    name: String,
    street: String,
    city: String,
    state: String,
    country: String,
    zipCode: String
  },

  // Terms
  paymentTerms: {
    type: String,
    trim: true
  },
  notes: {
    type: String,
    trim: true
  },

  // PDF
  pdfPath: {
    type: String
  },

  // Assignment
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  // Reminders
  remindersSent: [{
    sentAt: { type: Date, default: Date.now },
    type: { type: String, enum: ['upcoming', 'due', 'overdue'] }
  }],
  nextReminderDate: {
    type: Date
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

// Virtual for days overdue
invoiceSchema.virtual('daysOverdue').get(function() {
  if (this.status !== 'overdue' && this.status !== 'partially_paid') return 0;
  if (!this.dueDate) return 0;

  const now = new Date();
  const due = new Date(this.dueDate);
  const diffTime = now - due;
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  return diffDays > 0 ? diffDays : 0;
});

// Index for search
invoiceSchema.index({
  invoiceNumber: 'text',
  title: 'text',
  description: 'text'
});

// Pre-save middleware
invoiceSchema.pre('validate', function(next) {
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

  // Calculate tax amount
  const taxableAmount = this.subtotal - this.discountAmount;
  this.taxAmount = (taxableAmount * this.taxRate) / 100;

  // Calculate total
  this.totalAmount = taxableAmount + this.taxAmount;

  // Calculate paid amount and balance
  this.paidAmount = this.payments.reduce((sum, payment) => sum + payment.amount, 0);
  this.balanceDue = this.totalAmount - this.paidAmount;

  // Update status based on payments
  if (this.paidAmount >= this.totalAmount) {
    this.status = 'paid';
    if (!this.paidDate) {
      this.paidDate = new Date();
    }
  } else if (this.paidAmount > 0) {
    this.status = 'partially_paid';
  }

  // Check for overdue
  if (this.balanceDue > 0 && new Date() > new Date(this.dueDate)) {
    if (this.status !== 'paid' && this.status !== 'cancelled' && this.status !== 'draft') {
      this.status = 'overdue';
    }
  }

  // Track status changes
  if (this.isModified('status') && !this.isNew) {
    this.statusHistory.push({
      status: this.status,
      changedAt: new Date()
    });
  }

  next();
});

// Static method to generate invoice number
invoiceSchema.statics.generateInvoiceNumber = async function() {
  const today = new Date();
  const year = today.getFullYear().toString().slice(-2);
  const month = (today.getMonth() + 1).toString().padStart(2, '0');

  const prefix = `INV${year}${month}`;

  const lastInvoice = await this.findOne({
    invoiceNumber: new RegExp(`^${prefix}`)
  }).sort({ invoiceNumber: -1 });

  let sequence = 1;
  if (lastInvoice) {
    const lastSequence = parseInt(lastInvoice.invoiceNumber.slice(-4));
    sequence = lastSequence + 1;
  }

  return `${prefix}${sequence.toString().padStart(4, '0')}`;
};

// Method to add payment
invoiceSchema.methods.addPayment = function(paymentData) {
  this.payments.push(paymentData);
  return this;
};

// Method to check and update overdue status
invoiceSchema.methods.checkOverdue = function() {
  if (this.balanceDue > 0 && new Date() > new Date(this.dueDate)) {
    if (this.status === 'sent' || this.status === 'viewed' || this.status === 'partially_paid') {
      this.status = 'overdue';
    }
  }
  return this;
};

module.exports = mongoose.model('Invoice', invoiceSchema);

const mongoose = require('mongoose');

const contactSchema = new mongoose.Schema({
  firstName: {
    type: String,
    required: true,
    trim: true
  },
  lastName: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    lowercase: true
  },
  phone: {
    type: String,
    trim: true
  },
  jobTitle: {
    type: String,
    trim: true
  },
  isPrimary: {
    type: Boolean,
    default: false
  },
  department: {
    type: String,
    trim: true
  },
  notes: {
    type: String,
    trim: true
  }
}, {
  timestamps: true
});

const communicationLogSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['email', 'call', 'meeting', 'video_call', 'message', 'other'],
    required: true
  },
  subject: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  contact: {
    type: mongoose.Schema.Types.ObjectId
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  outcome: {
    type: String,
    trim: true
  },
  followUpDate: {
    type: Date
  },
  attachments: [{
    name: String,
    path: String,
    type: String
  }]
}, {
  timestamps: true
});

const documentationSchema = new mongoose.Schema({
  title: {
    type: String,
    required: [true, 'File title is required'],
    trim: true,
    maxlength: [100, 'File title cannot exceed 100 characters']
  },
  driveLink: {
    type: String,
    required: [true, 'Drive link is required'],
    trim: true,
    maxlength: [2000, 'Drive link is too long'],
    validate: {
      validator: (v) => /^https?:\/\/\S+$/i.test(v),
      message: 'Drive link must be a valid http(s) URL'
    }
  },
  description: {
    type: String,
    trim: true,
    default: '',
    maxlength: [50, 'Description cannot exceed 50 characters']
  }
}, { timestamps: true });

const documentSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  path: {
    type: String,
    required: true
  },
  type: {
    type: String,
    required: true
  },
  size: {
    type: Number
  },
  category: {
    type: String,
    enum: ['contract', 'proposal', 'invoice', 'report', 'other'],
    default: 'other'
  },
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

const contractSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  type: {
    type: String,
    enum: ['project', 'retainer', 'outsourcing', 'support', 'other'],
    required: true
  },
  startDate: {
    type: Date,
    required: true
  },
  endDate: {
    type: Date
  },
  value: {
    type: Number,
    required: true
  },
  currency: {
    type: String,
    default: 'USD'
  },
  status: {
    type: String,
    enum: ['draft', 'active', 'completed', 'terminated', 'expired'],
    default: 'draft'
  },
  services: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Service'
  }],
  renewalDate: {
    type: Date
  },
  autoRenewal: {
    type: Boolean,
    default: false
  },
  terms: {
    type: String,
    trim: true
  },
  document: {
    type: mongoose.Schema.Types.ObjectId
  }
}, {
  timestamps: true
});

const serviceSubscriptionSchema = new mongoose.Schema({
  service: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Service',
    required: true
  },
  startDate: {
    type: Date,
    required: true
  },
  endDate: {
    type: Date
  },
  status: {
    type: String,
    enum: ['active', 'paused', 'cancelled', 'expired'],
    default: 'active'
  },
  billingCycle: {
    type: String,
    enum: ['monthly', 'quarterly', 'annually', 'one_time'],
    default: 'monthly'
  },
  price: {
    type: Number,
    required: true
  },
  currency: {
    type: String,
    default: 'USD'
  }
}, {
  timestamps: true
});

const clientSchema = new mongoose.Schema({
  // Company Information
  companyName: {
    type: String,
    required: [true, 'Company name is required'],
    trim: true,
    unique: true
  },
  displayName: {
    type: String,
    trim: true
  },
  industry: {
    type: String,
    trim: true
  },
  companySize: {
    type: String,
    enum: ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+']
  },
  website: {
    type: String,
    trim: true
  },
  logo: {
    type: String
  },

  // Address
  address: {
    street: String,
    city: String,
    state: String,
    country: String,
    zipCode: String
  },

  // Billing Address
  billingAddress: {
    street: String,
    city: String,
    state: String,
    country: String,
    zipCode: String,
    sameAsAddress: { type: Boolean, default: true }
  },

  // Contacts
  contacts: [contactSchema],

  // Communication Log
  communicationLog: [communicationLogSchema],

  // Documents
  documents: [documentSchema],

  // Documentation: a short list of client-related reference links (e.g. Drive files)
  documentation: [documentationSchema],

  // Contracts
  contracts: [contractSchema],

  // Service Subscriptions
  serviceSubscriptions: [serviceSubscriptionSchema],

  // Account Details
  accountManager: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  status: {
    type: String,
    enum: ['prospect', 'active', 'inactive', 'churned'],
    default: 'active'
  },
  tier: {
    type: String,
    enum: ['standard', 'premium', 'enterprise'],
    default: 'standard'
  },

  // Financial
  allocatedBudget: {
    type: Number,
    min: 0,
    default: null
  },
  monthlyRetainer: {
    type: Number,
    min: 0,
    default: null
  },
  creditLimit: {
    type: Number,
    default: 0
  },
  paymentTerms: {
    type: Number, // Days
    default: 30
  },
  taxId: {
    type: String,
    trim: true
  },
  currency: {
    type: String,
    default: 'USD'
  },

  // Metrics
  totalRevenue: {
    type: Number,
    default: 0
  },
  projectsCount: {
    type: Number,
    default: 0
  },
  activeProjectsCount: {
    type: Number,
    default: 0
  },

  // Source
  source: {
    type: String,
    enum: ['lead_conversion', 'direct', 'referral', 'partner', 'other'],
    default: 'direct'
  },
  convertedFromLead: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Lead',
  },

  // Notes & Tags
  notes: {
    type: String,
    trim: true
  },
  tags: [{
    type: String,
    trim: true
  }],

  // Status
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Virtual for primary contact
clientSchema.virtual('primaryContact').get(function() {
  return this.contacts?.find(c => c.isPrimary) || this.contacts?.[0];
});

// Index for search
clientSchema.index({
  companyName: 'text',
  'contacts.email': 'text',
  'contacts.firstName': 'text',
  'contacts.lastName': 'text'
});

// One lead → at most one auto-created client (sparse so direct clients are unaffected)
clientSchema.index(
  { convertedFromLead: 1 },
  { unique: true, sparse: true }
);

// Method to update revenue
clientSchema.methods.updateRevenue = async function() {
  const Invoice = mongoose.model('Invoice');
  const result = await Invoice.aggregate([
    { $match: { client: this._id, status: 'paid' } },
    { $group: { _id: null, total: { $sum: '$totalAmount' } } }
  ]);
  this.totalRevenue = result[0]?.total || 0;
  await this.save();
};

module.exports = mongoose.model('Client', clientSchema);

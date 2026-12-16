const Joi = require('joi');
const { LEAD_CATEGORIES, categoryListText } = require('../utils/leadCategories');
const { STAGE_VALUES } = require('../utils/leadStages');
const { isDateKey } = require('../utils/istDate');
const { EXPENSE_CATEGORIES, MIN_EXPENSE_AMOUNT, MAX_EXPENSE_AMOUNT } = require('../utils/expenseCategories');

const LEAD_SOURCES = ['website', 'referral', 'linkedin', 'cold_call', 'cold_email', 'whatsapp', 'conference', 'advertisement', 'partner', 'other'];
const LOST_REASON_CODES = ['price_too_high', 'chose_competitor', 'no_response', 'not_a_fit', 'budget_or_timing', 'in_house', 'other'];
const CATEGORY_MESSAGE = `Lead category must be ${categoryListText()}`;

// Date-only fields are 'YYYY-MM-DD' strings (the calendar date in IST). Whether a date may be in the past
// depends on the lead's current value, so the controllers check that.
const dateKey = (label) => Joi.string().custom((v, helpers) => (isDateKey(v) ? v : helpers.error('any.invalid'))).messages({
  'any.invalid': `${label} must be a valid date (YYYY-MM-DD)`,
  'string.empty': `${label} is required`
});

// Phone: optional +, then digits, spaces, hyphens and brackets; 7 to 15 digits in all.
const phoneField = Joi.string().trim().custom((v, helpers) => {
  const digits = v.replace(/\D/g, '').length;
  return /^\+?[\d\s\-()]+$/.test(v) && digits >= 7 && digits <= 15 ? v : helpers.error('any.invalid');
}).messages({ 'any.invalid': 'Phone must have 7 to 15 digits (spaces, hyphens, brackets and a leading + are allowed)' });

// LinkedIn: a linkedin.com URL; https:// is added when missing.
const linkedinField = Joi.string().trim().max(300).custom((v, helpers) => {
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const host = new URL(withScheme).hostname.toLowerCase();
    return host === 'linkedin.com' || host.endsWith('.linkedin.com') ? withScheme : helpers.error('any.invalid');
  } catch (e) {
    return helpers.error('any.invalid');
  }
}).messages({ 'any.invalid': 'LinkedIn must be a linkedin.com link' });

const proposalFields = {
  amount: Joi.number().greater(0),
  currency: Joi.string().valid('INR', 'USD'),
  date: dateKey('Proposal date')
};
const { RETIRED_PERMISSIONS } = require('../utils/permissions');

// Generic validation middleware factory
const validate = (schema, property = 'body') => {
  return (req, res, next) => {
    const { error, value } = schema.validate(req[property], {
      abortEarly: false,
      stripUnknown: true
    });

    if (error) {
      const errors = error.details.map(detail => ({
        field: detail.path.join('.'),
        message: detail.message.replace(/"/g, '')
      }));

      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors
      });
    }

    req[property] = value;
    next();
  };
};

// Common validation schemas
const schemas = {
  // Auth schemas
  register: Joi.object({
    firstName: Joi.string().required().max(50),
    lastName: Joi.string().required().max(50),
    email: Joi.string().email().required(),
    password: Joi.string().min(6).required(),
    role: Joi.string().max(40), // checked against the Role collection by the controller
    phone: Joi.string().allow(''),
    jobRole: Joi.string().max(60).allow(null, ''), // checked against the JobRole collection by the controller
    permissions: Joi.array().items(Joi.string())
  }),

  login: Joi.object({
    email: Joi.string().email().required(),
    password: Joi.string().required()
  }),

  updatePassword: Joi.object({
    currentPassword: Joi.string().required(),
    newPassword: Joi.string().min(6).required()
  }),

  // A person's own email preferences (PUT /api/auth/preferences)
  updatePreferences: Joi.object({
    kpiReminderEmails: Joi.boolean().required()
  }),

  // User schemas
  updateUser: Joi.object({
    firstName: Joi.string().max(50),
    lastName: Joi.string().max(50),
    email: Joi.string().email(),
    password: Joi.string().min(6).allow(''),
    phone: Joi.string().allow(''),
    jobRole: Joi.string().max(60).allow(null, ''),
    skills: Joi.array().items(Joi.string()),
    availability: Joi.string().valid('available', 'partially_available', 'unavailable'),
    workMode: Joi.string().valid('office', 'remote'),
    hourlyRate: Joi.number().min(0),
    isActive: Joi.boolean()
  }),

  updateUserPermissions: Joi.object({
    permissions: Joi.array().items(Joi.string().valid(...RETIRED_PERMISSIONS).strip(), Joi.string().valid(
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
    )).required()
  }),

  // Service schemas
  createService: Joi.object({
    name: Joi.string().required().max(100),
    code: Joi.string().required().uppercase(),
    description: Joi.string().allow(''),
    basePrice: Joi.number().min(0),
    priceUnit: Joi.string().valid('hour', 'day', 'project', 'month'),
    category: Joi.string().allow(''),
    icon: Joi.string(),
    color: Joi.string()
  }),

  // Lead schemas
  createLead: Joi.object({
    // individual (default) needs a first and last name; a company lead is just the organisation
    entityType: Joi.string().valid('individual', 'company').default('individual'),
    // Mandatory for every new lead; exactly the two permitted values
    category: Joi.string().valid(...LEAD_CATEGORIES).required().messages({
      'any.required': 'Lead category is required',
      'string.empty': 'Lead category is required',
      'any.only': CATEGORY_MESSAGE
    }),
    firstName: Joi.string().when('entityType', { is: 'company', then: Joi.string().allow('').optional(), otherwise: Joi.string().required() }),
    lastName: Joi.string().when('entityType', { is: 'company', then: Joi.string().allow('').optional(), otherwise: Joi.string().required() }),
    email: Joi.string().email().required(),
    phone: phoneField.allow(''),
    linkedinUrl: linkedinField.allow(''),
    jobTitle: Joi.string().allow(''),
    company: Joi.string().required(),
    companySize: Joi.string().valid('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+').empty(''),
    industry: Joi.string().allow(''),
    website: Joi.string().allow(''),
    source: Joi.string().valid(...LEAD_SOURCES).required().messages({ 'any.required': 'Lead source is required', 'any.only': 'Choose a valid lead source' }),
    sourceDetails: Joi.string().allow(''),
    servicesInterested: Joi.array().items(Joi.string()).min(1).required().messages({ 'any.required': 'Choose at least one service', 'array.min': 'Choose at least one service' }),
    expectedCloseDate: dateKey('Expected close date').required().messages({ 'any.required': 'Expected close date is required' }),
    nextFollowUpDate: dateKey('Next follow-up date').required().messages({ 'any.required': 'Next follow-up date is required' }),
    requirements: Joi.string().allow(''),
    notes: Joi.string().allow(''),
    tags: Joi.array().items(Joi.string()),
    priority: Joi.string().valid('low', 'medium', 'high', 'urgent').empty(''),
    assignedTo: Joi.string().hex().length(24).required().messages({ 'any.required': 'Choose an owner', 'string.empty': 'Choose an owner', 'string.length': 'Choose an owner', 'string.hex': 'Choose an owner' })
  }).custom((v, helpers) => (v.phone || v.linkedinUrl ? v : helpers.message('Add a phone number or a LinkedIn link'))),

  updateLead: Joi.object({
    // Can be changed, never cleared: a lead can't go back to "no category"
    category: Joi.string().valid(...LEAD_CATEGORIES).messages({ 'any.only': CATEGORY_MESSAGE }),
    firstName: Joi.string(),
    lastName: Joi.string(),
    email: Joi.string().email(),
    phone: phoneField.allow(''),
    linkedinUrl: linkedinField.allow(''),
    jobTitle: Joi.string().allow(''),
    company: Joi.string(),
    companySize: Joi.string().valid('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+').empty(''),
    industry: Joi.string().allow(''),
    website: Joi.string().allow(''),
    source: Joi.string().valid(...LEAD_SOURCES).messages({ 'any.only': 'Choose a valid lead source' }),
    sourceDetails: Joi.string().allow(''),
    servicesInterested: Joi.array().items(Joi.string()).min(1).messages({ 'array.min': 'Choose at least one service' }),
    expectedCloseDate: dateKey('Expected close date'),
    nextFollowUpDate: dateKey('Next follow-up date'),
    // The current proposal; send the fields that change (amount, currency, date)
    proposal: Joi.object(proposalFields).min(1),
    requirements: Joi.string().allow(''),
    notes: Joi.string().allow(''),
    tags: Joi.array().items(Joi.string()),
    priority: Joi.string().valid('low', 'medium', 'high', 'urgent').empty(''),
    assignedTo: Joi.string().allow(null, '')
  }),

  // Investors (own collection, shares the individual/company dimension with leads)
  createInvestor: Joi.object({
    entityType: Joi.string().valid('individual', 'company').default('individual'),
    firstName: Joi.string().trim().max(50).when('entityType', { is: 'company', then: Joi.string().allow('').optional(), otherwise: Joi.string().required() }),
    lastName: Joi.string().trim().max(50).when('entityType', { is: 'company', then: Joi.string().allow('').optional(), otherwise: Joi.string().required() }),
    company: Joi.string().trim().max(200).when('entityType', { is: 'company', then: Joi.string().required(), otherwise: Joi.string().allow('').optional() }),
    jobTitle: Joi.string().allow(''),
    email: Joi.string().email().required(),
    phone: Joi.string().allow(''),
    website: Joi.string().allow(''),
    investorType: Joi.string().valid('angel', 'venture_capital', 'private_equity', 'family_office', 'corporate', 'other').empty(''),
    status: Joi.string().valid('prospect', 'contacted', 'interested', 'committed', 'passed').empty(''),
    investmentFocus: Joi.string().allow('').max(200),
    ticketSize: Joi.object({ min: Joi.number().min(0), max: Joi.number().min(0), currency: Joi.string() }),
    source: Joi.string().allow('').max(100),
    assignedTo: Joi.string().allow(null, ''),
    notes: Joi.string().allow('').max(5000),
    tags: Joi.array().items(Joi.string())
  }),

  // entityType is deliberately absent: it cannot be changed after creation (stripUnknown drops it)
  updateInvestor: Joi.object({
    firstName: Joi.string().trim().max(50),
    lastName: Joi.string().trim().max(50),
    company: Joi.string().trim().max(200),
    jobTitle: Joi.string().allow(''),
    email: Joi.string().email(),
    phone: Joi.string().allow(''),
    website: Joi.string().allow(''),
    investorType: Joi.string().valid('angel', 'venture_capital', 'private_equity', 'family_office', 'corporate', 'other').empty(''),
    status: Joi.string().valid('prospect', 'contacted', 'interested', 'committed', 'passed').empty(''),
    investmentFocus: Joi.string().allow('').max(200),
    ticketSize: Joi.object({ min: Joi.number().min(0), max: Joi.number().min(0), currency: Joi.string() }),
    source: Joi.string().allow('').max(100),
    assignedTo: Joi.string().allow(null, ''),
    notes: Joi.string().allow('').max(5000),
    tags: Joi.array().items(Joi.string())
  }),

  // Assign a category to several (legacy) leads at once
  bulkLeadCategory: Joi.object({
    ids: Joi.array().items(Joi.string().hex().length(24)).min(1).max(1000).required(),
    category: Joi.string().valid(...LEAD_CATEGORIES).required().messages({ 'any.only': CATEGORY_MESSAGE })
  }),

  updateLeadStage: Joi.object({
    stage: Joi.string().valid(...STAGE_VALUES).required(),
    // Lost: a reason code is required; the note is required for 'other'
    lostReasonCode: Joi.string().valid(...LOST_REASON_CODES).messages({ 'any.only': 'Choose a valid reason for losing the lead' }),
    lostNote: Joi.string().trim().max(100).allow('').messages({ 'string.max': 'The note can be at most 100 characters' }),
    // Entering Proposal Sent: the amount and date may come in the same request
    proposal: Joi.object(proposalFields),
    // Reopening a Lost lead needs the next follow-up date
    nextFollowUpDate: dateKey('Next follow-up date')
  }).custom((v, helpers) => {
    if (v.stage === 'lost') {
      if (!v.lostReasonCode) return helpers.message('Choose a reason for losing the lead');
      if (v.lostReasonCode === 'other' && !v.lostNote) return helpers.message('Add a short note (up to 100 characters) when the reason is Other');
    }
    return v;
  }),

  // Client schemas
  createClient: Joi.object({
    companyName: Joi.string().required(),
    displayName: Joi.string().allow(''),
    industry: Joi.string().allow(''),
    companySize: Joi.string().valid('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'),
    website: Joi.string().allow(''),
    address: Joi.object({
      street: Joi.string().allow(''),
      city: Joi.string().allow(''),
      state: Joi.string().allow(''),
      country: Joi.string().allow(''),
      zipCode: Joi.string().allow('')
    }),
    billingAddress: Joi.object({
      street: Joi.string().allow(''),
      city: Joi.string().allow(''),
      state: Joi.string().allow(''),
      country: Joi.string().allow(''),
      zipCode: Joi.string().allow(''),
      sameAsAddress: Joi.boolean()
    }),
    contacts: Joi.array().items(Joi.object({
      firstName: Joi.string().required(),
      lastName: Joi.string().required(),
      email: Joi.string().email().required(),
      phone: Joi.string().allow(''),
      jobTitle: Joi.string().allow(''),
      isPrimary: Joi.boolean(),
      department: Joi.string().allow(''),
      notes: Joi.string().allow('')
    })),
    accountManager: Joi.string().allow(null, ''),
    tier: Joi.string().valid('standard', 'premium', 'enterprise'),
    allocatedBudget: Joi.number().min(0).allow(null, ''),
    monthlyRetainer: Joi.number().min(0).allow(null, ''),
    creditLimit: Joi.number().min(0),
    paymentTerms: Joi.number().min(0),
    taxId: Joi.string().allow(''),
    notes: Joi.string().allow(''),
    tags: Joi.array().items(Joi.string())
  }),

  updateClient: Joi.object({
    companyName: Joi.string(),
    displayName: Joi.string().allow(''),
    industry: Joi.string().allow(''),
    companySize: Joi.string().valid('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'),
    website: Joi.string().allow(''),
    address: Joi.object({
      street: Joi.string().allow(''),
      city: Joi.string().allow(''),
      state: Joi.string().allow(''),
      country: Joi.string().allow(''),
      zipCode: Joi.string().allow('')
    }),
    billingAddress: Joi.object({
      street: Joi.string().allow(''),
      city: Joi.string().allow(''),
      state: Joi.string().allow(''),
      country: Joi.string().allow(''),
      zipCode: Joi.string().allow(''),
      sameAsAddress: Joi.boolean()
    }),
    contacts: Joi.array().items(Joi.object({
      firstName: Joi.string(),
      lastName: Joi.string(),
      email: Joi.string().email(),
      phone: Joi.string().allow(''),
      jobTitle: Joi.string().allow(''),
      isPrimary: Joi.boolean(),
      department: Joi.string().allow(''),
      notes: Joi.string().allow('')
    })),
    accountManager: Joi.string().allow(null, ''),
    tier: Joi.string().valid('standard', 'premium', 'enterprise'),
    status: Joi.string().valid('prospect', 'active', 'inactive', 'churned'),
    allocatedBudget: Joi.number().min(0).allow(null, ''),
    monthlyRetainer: Joi.number().min(0).allow(null, ''),
    creditLimit: Joi.number().min(0),
    paymentTerms: Joi.number().min(0),
    taxId: Joi.string().allow(''),
    notes: Joi.string().allow(''),
    tags: Joi.array().items(Joi.string())
  }).min(1),

  // Quote schemas
  createQuote: Joi.object({
    lead: Joi.string().allow(null, ''),
    client: Joi.string().allow(null, ''),
    title: Joi.string().required(),
    description: Joi.string().allow(''),
    lineItems: Joi.array().items(Joi.object({
      service: Joi.string().allow(null, ''),
      description: Joi.string().required(),
      quantity: Joi.number().min(0).required(),
      unit: Joi.string().valid('hours', 'days', 'units', 'months', 'project'),
      unitPrice: Joi.number().min(0).required(),
      discount: Joi.number().min(0).max(100),
      tax: Joi.number().min(0)
    })).min(1),
    discountType: Joi.string().valid('percentage', 'fixed'),
    discountValue: Joi.number().min(0),
    taxRate: Joi.number().min(0),
    validUntil: Joi.date().required(),
    estimatedStartDate: Joi.date(),
    estimatedDuration: Joi.object({
      value: Joi.number(),
      unit: Joi.string().valid('days', 'weeks', 'months')
    }),
    termsAndConditions: Joi.string().allow(''),
    paymentTerms: Joi.string().allow(''),
    paymentSchedule: Joi.array().items(Joi.object({
      milestone: Joi.string(),
      percentage: Joi.number(),
      amount: Joi.number(),
      dueDate: Joi.date()
    })),
    internalNotes: Joi.string().allow(''),
    clientNotes: Joi.string().allow(''),
    tags: Joi.array().items(Joi.string())
  }),

  // Client sub-resources and lead activities (unknown fields are stripped, so a request cannot set _id, user, timestamps...)
  clientContact: Joi.object({
    firstName: Joi.string().trim().max(100).required(),
    lastName: Joi.string().trim().max(100).required(),
    email: Joi.string().email().required(),
    phone: Joi.string().max(50).allow(''),
    jobTitle: Joi.string().max(100).allow(''),
    isPrimary: Joi.boolean(),
    department: Joi.string().max(100).allow(''),
    notes: Joi.string().max(5000).allow('')
  }),
  clientContactUpdate: Joi.object({
    firstName: Joi.string().trim().max(100),
    lastName: Joi.string().trim().max(100),
    email: Joi.string().email(),
    phone: Joi.string().max(50).allow(''),
    jobTitle: Joi.string().max(100).allow(''),
    isPrimary: Joi.boolean(),
    department: Joi.string().max(100).allow(''),
    notes: Joi.string().max(5000).allow('')
  }),
  clientCommunication: Joi.object({
    type: Joi.string().valid('email', 'call', 'meeting', 'video_call', 'message', 'other').required(),
    subject: Joi.string().trim().max(300).required(),
    description: Joi.string().max(10000).allow(''),
    contact: Joi.string().hex().length(24).allow(null, ''),
    outcome: Joi.string().max(2000).allow(''),
    followUpDate: Joi.date().allow(null, ''),
    attachments: Joi.array().items(Joi.object({ name: Joi.string().max(300), path: Joi.string().max(1000), type: Joi.string().max(100) })).max(20)
  }),
  clientContract: Joi.object({
    name: Joi.string().trim().max(300).required(),
    type: Joi.string().valid('project', 'retainer', 'outsourcing', 'support', 'other').required(),
    startDate: Joi.date().required(),
    endDate: Joi.date().allow(null, ''),
    value: Joi.number().min(0).required(),
    currency: Joi.string().max(10),
    status: Joi.string().valid('draft', 'active', 'completed', 'terminated', 'expired'),
    services: Joi.array().items(Joi.string().hex().length(24)),
    renewalDate: Joi.date().allow(null, ''),
    autoRenewal: Joi.boolean(),
    terms: Joi.string().max(20000).allow(''),
    document: Joi.string().hex().length(24).allow(null, '')
  }),
  clientContractUpdate: Joi.object({
    name: Joi.string().trim().max(300),
    type: Joi.string().valid('project', 'retainer', 'outsourcing', 'support', 'other'),
    startDate: Joi.date(),
    endDate: Joi.date().allow(null, ''),
    value: Joi.number().min(0),
    currency: Joi.string().max(10),
    status: Joi.string().valid('draft', 'active', 'completed', 'terminated', 'expired'),
    services: Joi.array().items(Joi.string().hex().length(24)),
    renewalDate: Joi.date().allow(null, ''),
    autoRenewal: Joi.boolean(),
    terms: Joi.string().max(20000).allow(''),
    document: Joi.string().hex().length(24).allow(null, '')
  }),
  clientSubscription: Joi.object({
    service: Joi.string().hex().length(24).required(),
    startDate: Joi.date().required(),
    endDate: Joi.date().allow(null, ''),
    status: Joi.string().valid('active', 'paused', 'cancelled', 'expired'),
    billingCycle: Joi.string().valid('monthly', 'quarterly', 'annually', 'one_time'),
    price: Joi.number().min(0).required(),
    currency: Joi.string().max(10)
  }),
  leadActivity: Joi.object({
    // Only these five can be logged by a person; system entries (stage, assignment...) are written by the server
    type: Joi.string().valid('note', 'call', 'email', 'whatsapp', 'meeting').required(),
    description: Joi.string().trim().max(10000).required(),
    metadata: Joi.object().unknown(true),
    occurredAt: Joi.date().iso().max('now').messages({ 'date.max': 'The date and time cannot be in the future' }),
    subject: Joi.string().trim().max(200).allow(''),
    link: Joi.string().trim().max(2000).uri({ scheme: ['http', 'https'] }).allow('').messages({ 'string.uri': 'Link must be a valid http(s) URL' }),
    // Required for a call, email, WhatsApp or meeting on an open lead (checked against the lead's stage by the controller)
    nextFollowUpDate: dateKey('Next follow-up date')
  }),
  // Editing a manual activity: the type, text and when it happened. System entries cannot be edited.
  updateLeadActivity: Joi.object({
    type: Joi.string().valid('note', 'call', 'email', 'whatsapp', 'meeting'),
    description: Joi.string().trim().max(10000),
    occurredAt: Joi.date().iso().max('now').messages({ 'date.max': 'The date and time cannot be in the future' }),
    subject: Joi.string().trim().max(200).allow(''),
    link: Joi.string().trim().max(2000).uri({ scheme: ['http', 'https'] }).allow('').messages({ 'string.uri': 'Link must be a valid http(s) URL' })
  }).min(1),
  // CSV import: file-level defaults plus up to 200 rows per request. Each row is validated like a new lead.
  importLeads: Joi.object({
    defaults: Joi.object({
      assignedTo: Joi.string().hex().length(24),
      category: Joi.string().valid(...LEAD_CATEGORIES).messages({ 'any.only': CATEGORY_MESSAGE }),
      source: Joi.string().valid(...LEAD_SOURCES),
      servicesInterested: Joi.array().items(Joi.string()),
      expectedCloseDate: dateKey('Expected close date'),
      nextFollowUpDate: dateKey('Next follow-up date')
    }).default({}),
    rows: Joi.array().items(Joi.object().unknown(true)).min(1).max(200).required()
  }),
  dismissDuplicate: Joi.object({
    otherLeadId: Joi.string().hex().length(24).required()
  }),
  leadFollowUp: Joi.object({
    nextFollowUpDate: dateKey('Next follow-up date').required().messages({ 'any.required': 'Next follow-up date is required' })
  }),
  userAvailability: Joi.object({
    availability: Joi.string().valid('available', 'partially_available', 'unavailable').required()
  }),

  // Invoice schemas
  createInvoice: Joi.object({
    client: Joi.string().required(),
    project: Joi.any().strip(), // the Projects feature is gone; old clients may still send it
    quote: Joi.string().allow(null, ''),
    title: Joi.string().allow(''),
    description: Joi.string().allow(''),
    type: Joi.string().valid('standard', 'recurring', 'milestone', 'final'),
    recurring: Joi.object({
      isRecurring: Joi.boolean(),
      frequency: Joi.string().valid('weekly', 'monthly', 'quarterly', 'annually'),
      endDate: Joi.date()
    }),
    lineItems: Joi.array().items(Joi.object({
      description: Joi.string().required(),
      service: Joi.string().allow(null, ''),
      quantity: Joi.number().min(0).required(),
      unit: Joi.string().valid('hours', 'days', 'units', 'months', 'project'),
      unitPrice: Joi.number().min(0).required(),
      discount: Joi.number().min(0).max(100),
      tax: Joi.number().min(0)
    })).min(1),
    discountType: Joi.string().valid('percentage', 'fixed'),
    discountValue: Joi.number().min(0),
    taxRate: Joi.number().min(0),
    dueDate: Joi.date().required(),
    paymentTerms: Joi.string().allow(''),
    notes: Joi.string().allow(''),
    tags: Joi.array().items(Joi.string())
  }),

  addPayment: Joi.object({
    amount: Joi.number().required().min(0),
    method: Joi.string().valid('bank_transfer', 'credit_card', 'paypal', 'check', 'cash', 'other').required(),
    transactionId: Joi.string().allow(''),
    paidAt: Joi.date(),
    notes: Joi.string().allow('')
  }),

  // Email template schemas
  createEmailTemplate: Joi.object({
    name: Joi.string().required(),
    subject: Joi.string().required(),
    body: Joi.string().required(),
    category: Joi.string().valid('lead', 'client', 'project', 'quote', 'invoice', 'notification', 'system', 'marketing'),
    variables: Joi.array().items(Joi.object({
      name: Joi.string(),
      description: Joi.string(),
      defaultValue: Joi.string()
    }))
  }),

  // Expense schemas
  // The receipt is never accepted from the body: the route attaches it from the validated upload (routes/expenses.js).
  // paidBy is optional: it defaults to the caller, and only superadmin / expenses.manage_all may name someone else.
  createExpense: Joi.object({
    description: Joi.string().required().max(200),
    amount: Joi.number().required().min(MIN_EXPENSE_AMOUNT).max(MAX_EXPENSE_AMOUNT).precision(2),
    category: Joi.string().valid(...EXPENSE_CATEGORIES).required(),
    remarks: Joi.string().allow('').max(500),
    paidBy: Joi.string().pattern(/^[0-9a-fA-F]{24}$/),
    date: Joi.date(),
    notifyByEmail: Joi.boolean().default(false)
  }),

  updateExpense: Joi.object({
    description: Joi.string().max(200),
    amount: Joi.number().min(MIN_EXPENSE_AMOUNT).max(MAX_EXPENSE_AMOUNT).precision(2),
    category: Joi.string().valid(...EXPENSE_CATEGORIES),
    remarks: Joi.string().allow('').max(500),
    paidBy: Joi.string().pattern(/^[0-9a-fA-F]{24}$/),
    date: Joi.date(),
    notifyByEmail: Joi.boolean().default(false)
  }),

  budgetsQuery: Joi.object({
    month: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/)
  }),

  budgetCategoryParams: Joi.object({
    category: Joi.string().valid(...EXPENSE_CATEGORIES).required()
  }),

  setBudget: Joi.object({
    monthlyLimit: Joi.number().required().min(0).max(100000000).precision(2)
  }),

  settlementPreviewQuery: Joi.object({
    startDate: dateKey('Start date'),
    endDate: dateKey('End date')
  }),

  // The client never sends expense ids: only the period, the fingerprint it previewed, and an idempotency token.
  executeSettlement: Joi.object({
    startDate: dateKey('Start date').required(),
    endDate: dateKey('End date').required(),
    fingerprint: Joi.string().hex().length(64).required(),
    token: Joi.string().pattern(/^[A-Za-z0-9_-]{16,64}$/).required(),
    attested: Joi.boolean().valid(true).required(),
    hideAfter: Joi.boolean()
  }),

  // Hiding settled expenses from the list: both dates or neither (neither means every settled expense).
  hidePreviewQuery: Joi.object({
    startDate: dateKey('Start date'),
    endDate: dateKey('End date')
  }),
  hideRange: Joi.object({
    startDate: dateKey('Start date'),
    endDate: dateKey('End date'),
    fingerprint: Joi.string().hex().length(64).required(),
    reason: Joi.string().trim().min(5).max(300).required()
  }),

  settlementListQuery: Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(50).default(20)
  }),

  reopenReason: Joi.object({
    reason: Joi.string().trim().min(5).max(300).required()
  }),

  deleteExpense: Joi.object({
    reason: Joi.string().trim().allow('').max(200)
  }),

  listExpenses: Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    category: Joi.string().valid(...EXPENSE_CATEGORIES),
    paidBy: Joi.string().pattern(/^[0-9a-fA-F]{24}$/),
    status: Joi.string().valid('all', 'outstanding', 'settled').default('all'),
    startDate: dateKey('Start date'),
    endDate: dateKey('End date'),
    minAmount: Joi.number().min(0),
    maxAmount: Joi.number().min(0),
    search: Joi.string().trim().allow('').max(100),
    // Superadmin's list only: whether settled expenses they hid are left out (default), shown too, or shown alone.
    hidden: Joi.string().valid('exclude', 'include', 'only').default('exclude'),
    sort: Joi.string().valid('date_desc', 'date_asc', 'amount_desc', 'amount_asc').default('date_desc')
  }),

  // Leave. Dates are IST calendar dates (YYYY-MM-DD). days, status, user, reviewer and history are never accepted from the client.
  createLeave: Joi.object({
    leaveType: Joi.string().valid('monthly_paid', 'longer').required(),
    startDate: dateKey('Start date').required(),
    endDate: dateKey('End date').required(),
    // Required (checked by the service) only once the leave bank is on, so they are optional here.
    category: Joi.string().valid('sick', 'paid', 'unpaid'),
    reasonCategory: Joi.string().valid('serious_health', 'emergency', 'personal_planned', 'other'),
    reason: Joi.string().trim().required().max(500)
      .when('leaveType', { is: 'longer', then: Joi.string().min(30), otherwise: Joi.string().min(5) })
      .messages({
        'string.min': 'Please explain the reason in a little more detail (regular leave: at least 5 characters, longer leave: at least 30)',
        'string.empty': 'Please give a reason',
        'any.required': 'Please give a reason'
      })
  }),
  previewLeave: Joi.object({
    leaveType: Joi.string().valid('monthly_paid', 'longer').required(),
    category: Joi.string().valid('sick', 'paid', 'unpaid'),
    reasonCategory: Joi.string().valid('serious_health', 'emergency', 'personal_planned', 'other'),
    startDate: dateKey('Start date').required(),
    endDate: dateKey('End date').required()
  }),
  updateLeaveStatus: Joi.object({
    status: Joi.string().valid('Approved', 'Rejected').required(),
    adminComments: Joi.string().trim().allow('').max(500)
  }),
  leaveReason: Joi.object({ reason: Joi.string().trim().allow('').max(500) }),
  leaveReasonRequired: Joi.object({
    reason: Joi.string().trim().min(5).max(500).required().messages({ 'string.min': 'Give a reason (at least 5 characters)', 'string.empty': 'Give a reason', 'any.required': 'Give a reason' })
  }),
  listLeaves: Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
    status: Joi.string().valid('Pending', 'Approved', 'Rejected', 'Expired', 'Cancelled'),
    leaveType: Joi.string().valid('monthly_paid', 'longer'),
    user: Joi.string().pattern(/^[0-9a-fA-F]{24}$/),
    from: dateKey('From date'),
    to: dateKey('To date'),
    queue: Joi.string().valid('needs_review'),
    search: Joi.string().trim().allow('').max(100)
  }),
  leaveBalanceQuery: Joi.object({
    userId: Joi.string().pattern(/^[0-9a-fA-F]{24}$/),
    month: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/)
  }),
  updateLeavePolicy: Joi.object({
    regularAllowanceDays: Joi.number().integer().min(0).max(31),
    regularPendingExpiryHours: Joi.number().integer().min(1).max(720),
    ceoRecipient: Joi.string().trim().email().max(200),
    bankStartMonth: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).messages({ 'string.pattern.base': 'Bank start month must be YYYY-MM' }),
    categoryRulesStartMonth: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).messages({ 'string.pattern.base': 'Start month must be YYYY-MM' }),
    sickMonthlyDays: Joi.number().integer().min(0).max(31)
  }).min(1),
  leaveBankStatementQuery: Joi.object({ userId: Joi.string().pattern(/^[0-9a-fA-F]{24}$/) }),
  // startMonth: dry run of a leave bank start. cutoverMonth: dry run of moving to the paid sick and unpaid leave rules.
  leaveReconciliationQuery: Joi.object({
    startMonth: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).messages({ 'string.pattern.base': 'Start month must be YYYY-MM' }),
    cutoverMonth: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).messages({ 'string.pattern.base': 'Cutover month must be YYYY-MM' })
  }).or('startMonth', 'cutoverMonth').messages({ 'object.missing': 'Give a start month or a cutover month' }),
  leaveHolidaysQuery: Joi.object({ year: Joi.number().integer().min(2000).max(2100) }),
  leaveAdjustment: Joi.object({
    userId: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required(),
    days: Joi.number().integer().min(-366).max(366).invalid(0).required(),
    category: Joi.string().valid('sick'),
    month: Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/),
    reason: Joi.string().trim().min(5).max(500).required(),
    requestId: Joi.string().pattern(/^[A-Za-z0-9_-]{8,64}$/).required()
  }),

  createClientDocumentation: Joi.object({
    title: Joi.string().trim().required().max(100),
    driveLink: Joi.string().trim().uri({ scheme: ['http', 'https'] }).required().max(2000),
    description: Joi.string().trim().allow('').max(50)
  }),
  updateClientDocumentation: Joi.object({
    title: Joi.string().trim().max(100),
    driveLink: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(2000),
    description: Joi.string().trim().allow('').max(50)
  }),

  // Leads use the same reference-link rules as clients
  createLeadDocumentation: Joi.object({
    title: Joi.string().trim().required().max(100),
    driveLink: Joi.string().trim().uri({ scheme: ['http', 'https'] }).required().max(2000),
    description: Joi.string().trim().allow('').max(50)
  }),
  updateLeadDocumentation: Joi.object({
    title: Joi.string().trim().max(100),
    driveLink: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(2000),
    description: Joi.string().trim().allow('').max(50)
  }),

  // Text fields of the multipart PDF upload (validated after multer has parsed the body)
  // The proposal PDF has no fields: the file is the whole request
  uploadProposalFile: Joi.object({}),
  uploadDocumentationFile: Joi.object({
    title: Joi.string().trim().allow('').max(100),
    description: Joi.string().trim().allow('').max(50)
  }),

  createCredentialFolder: Joi.object({
    name: Joi.string().required(),
    credentials: Joi.array().items(Joi.object({
      identifier: Joi.string().required(),
      password: Joi.string().required()
    })).min(1).required()
  }),
  updateCredentialFolder: Joi.object({
    name: Joi.string().required()
  }),
  addCredential: Joi.object({
    identifier: Joi.string().required(),
    password: Joi.string().required()
  }),
  updateCredential: Joi.object({
    identifier: Joi.string(),
    password: Joi.string()
  }).min(1),

  // Pagination & filtering
  pagination: Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(10),
    sort: Joi.string(),
    order: Joi.string().valid('asc', 'desc').default('desc')
  }),

  // ID param
  mongoId: Joi.object({
    id: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required()
  })
};

module.exports = {
  validate,
  schemas
};

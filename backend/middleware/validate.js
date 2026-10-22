const Joi = require('joi');
const { LEAD_CATEGORIES } = require('../utils/leadCategories');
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
      'expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete',
      'leaves.view', 'leaves.create', 'leaves.manage',
      'reports.view', 'reports.export',
      'team.view', 'team.manage',
      'settings.view', 'settings.manage',
      'users.view', 'users.create', 'users.edit', 'users.delete',
      'broadcasts.view', 'broadcasts.create', 'broadcasts.edit', 'broadcasts.delete', 'broadcasts.send',
      'calendar.view', 'calendar.create', 'calendar.edit', 'calendar.delete',
      'kpis.view_all', 'kpis.manage'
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
      'any.only': 'Lead category must be Custom Development or General Marketing'
    }),
    firstName: Joi.string().when('entityType', { is: 'company', then: Joi.string().allow('').optional(), otherwise: Joi.string().required() }),
    lastName: Joi.string().when('entityType', { is: 'company', then: Joi.string().allow('').optional(), otherwise: Joi.string().required() }),
    email: Joi.string().email().required(),
    phone: Joi.string().allow(''),
    jobTitle: Joi.string().allow(''),
    company: Joi.string().required(),
    companySize: Joi.string().valid('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+').empty(''),
    industry: Joi.string().allow(''),
    website: Joi.string().allow(''),
    source: Joi.string().valid('website', 'referral', 'linkedin', 'cold_call', 'conference', 'advertisement', 'partner', 'other').empty(''),
    sourceDetails: Joi.string().allow(''),
    servicesInterested: Joi.array().items(Joi.string()),
    estimatedBudget: Joi.object({
      min: Joi.number().min(0),
      max: Joi.number().min(0),
      currency: Joi.string()
    }),
    expectedTimeline: Joi.string().valid('immediate', '1_month', '1_3_months', '3_6_months', '6_12_months', 'not_sure').empty(''),
    requirements: Joi.string().allow(''),
    notes: Joi.string().allow(''),
    tags: Joi.array().items(Joi.string()),
    priority: Joi.string().valid('low', 'medium', 'high', 'urgent').empty(''),
    assignedTo: Joi.string().allow(null, '')
  }),

  updateLead: Joi.object({
    // Can be changed, never cleared: a lead can't go back to "no category"
    category: Joi.string().valid(...LEAD_CATEGORIES).messages({ 'any.only': 'Lead category must be Custom Development or General Marketing' }),
    firstName: Joi.string(),
    lastName: Joi.string(),
    email: Joi.string().email(),
    phone: Joi.string().allow(''),
    jobTitle: Joi.string().allow(''),
    company: Joi.string(),
    companySize: Joi.string().valid('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+').empty(''),
    industry: Joi.string().allow(''),
    website: Joi.string().allow(''),
    source: Joi.string().valid('website', 'referral', 'linkedin', 'cold_call', 'conference', 'advertisement', 'partner', 'other').empty(''),
    sourceDetails: Joi.string().allow(''),
    servicesInterested: Joi.array().items(Joi.string()),
    estimatedBudget: Joi.object({
      min: Joi.number().min(0),
      max: Joi.number().min(0),
      currency: Joi.string()
    }),
    expectedTimeline: Joi.string().valid('immediate', '1_month', '1_3_months', '3_6_months', '6_12_months', 'not_sure').empty(''),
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
    category: Joi.string().valid(...LEAD_CATEGORIES).required().messages({ 'any.only': 'Lead category must be Custom Development or General Marketing' })
  }),

  updateLeadStage: Joi.object({
    stage: Joi.string().valid('new', 'qualified', 'proposal', 'negotiation', 'won', 'lost').required(),
    lostReason: Joi.string().when('stage', {
      is: 'lost',
      then: Joi.string().required(),
      otherwise: Joi.string().allow('')
    })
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
    type: Joi.string().valid('note', 'call', 'email', 'meeting', 'status_change', 'assignment').required(),
    description: Joi.string().trim().max(10000).required(),
    metadata: Joi.object().unknown(true)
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
  createExpense: Joi.object({
    description: Joi.string().required().max(200),
    amount: Joi.number().required().min(0),
    category: Joi.string().valid('Travel', 'Snacks', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous').required(),
    remarks: Joi.string().allow('').max(500),
    paidBy: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required(),
    receipt: Joi.object({
      data: Joi.string().required(),
      contentType: Joi.string().required(),
      filename: Joi.string().required(),
      size: Joi.number().required()
    }).required(),
    date: Joi.date(),
    notifyByEmail: Joi.boolean().default(false)
  }),

  updateExpense: Joi.object({
    description: Joi.string().max(200),
    amount: Joi.number().min(0),
    category: Joi.string().valid('Travel', 'Snacks', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous'),
    remarks: Joi.string().allow('').max(500),
    paidBy: Joi.string().pattern(/^[0-9a-fA-F]{24}$/),
    // Optional here (not sending a new file is valid — existing receipt is kept).
    // Mandatoriness is enforced instead by the controller-level guard above, which
    // checks the expense actually ends up with *some* receipt, old or new.
    receipt: Joi.object({
      data: Joi.string(),
      contentType: Joi.string(),
      filename: Joi.string(),
      size: Joi.number()
    }).optional(),
    date: Joi.date(),
    notifyByEmail: Joi.boolean().default(false)
  }),

  createLeave: Joi.object({
    leaveType: Joi.string().valid('monthly_paid', 'longer').required(),
    startDate: Joi.date().required(),
    endDate: Joi.date().required(),
    reason: Joi.string().required().max(500)
    // days is NOT accepted from client — computed server-side
  }),
  updateLeaveStatus: Joi.object({
    status: Joi.string().valid('Approved', 'Rejected').required(),
    adminComments: Joi.string().allow('').max(500)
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

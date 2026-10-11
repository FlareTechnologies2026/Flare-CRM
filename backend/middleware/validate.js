const Joi = require('joi');
const { LEAD_CATEGORIES } = require('../utils/leadCategories');
const { JOB_ROLE_KEYS } = require('../utils/jobRoles');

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
    role: Joi.string().valid('superadmin', 'admin', 'fte', 'intern'),
    phone: Joi.string().allow(''),
    department: Joi.string().allow(''),
    jobRole: Joi.string().valid(...JOB_ROLE_KEYS).allow(null, ''),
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
    department: Joi.string().allow(''),
    jobRole: Joi.string().valid(...JOB_ROLE_KEYS).allow(null, ''),
    skills: Joi.array().items(Joi.string()),
    availability: Joi.string().valid('available', 'partially_available', 'unavailable'),
    hourlyRate: Joi.number().min(0),
    isActive: Joi.boolean()
  }),

  updateUserPermissions: Joi.object({
    permissions: Joi.array().items(Joi.string().valid(
      'leads.view', 'leads.create', 'leads.edit', 'leads.delete',
      'clients.view', 'clients.create', 'clients.edit', 'clients.delete',
      'credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete',
      'projects.view', 'projects.create', 'projects.edit', 'projects.delete',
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

  // Project schemas
  createProject: Joi.object({
    name: Joi.string(),
    motive: Joi.string(),
    code: Joi.string().uppercase().allow('', null),
    description: Joi.string().allow(''),
    client: Joi.string().required(),
    quote: Joi.string().allow(null, ''),
    startDate: Joi.date().required(),
    priority: Joi.string().valid('low', 'medium', 'high', 'critical'),
    projectManager: Joi.string().allow(null, ''),
    budget: Joi.object({
      currency: Joi.string(),
      actual: Joi.number().min(0),
      breakdown: Joi.array()
    }),
    tags: Joi.array().items(Joi.string()),
    notes: Joi.string().allow('')
  }),

  createCard: Joi.object({
    title: Joi.string().required(),
    description: Joi.string().allow('').max(500),
    fileLink: Joi.string().uri({ scheme: ['http', 'https'] }).allow('').messages({
      'string.uri': 'File link must be a valid URL'
    }),
    status: Joi.string().valid('todo', 'in_progress', 'done'),
    assignees: Joi.array().items(Joi.string()).min(1).required(),
    deadline: Joi.date().allow(null),
    recurrence: Joi.object({
      type: Joi.string().valid('none', 'daily', 'weekly', 'monthly'),
      daysOfWeek: Joi.when('type', {
        is: 'weekly',
        then: Joi.array().items(Joi.number().integer().min(0).max(6)).min(1).required()
          .messages({ 'array.min': 'Select at least one weekday for weekly recurrence' }),
        otherwise: Joi.array().items(Joi.number().integer().min(0).max(6)).optional()
      }),
      dayOfMonth: Joi.when('type', {
        is: 'monthly',
        then: Joi.number().integer().min(1).max(31).required()
          .messages({ 'any.required': 'Day of month is required for monthly recurrence' }),
        otherwise: Joi.number().integer().min(1).max(31).allow(null).optional()
      })
    })
  }),

  updateCard: Joi.object({
    title: Joi.string(),
    description: Joi.string().allow('').max(500),
    fileLink: Joi.string().uri({ scheme: ['http', 'https'] }).allow('').messages({
      'string.uri': 'File link must be a valid URL'
    }),
    status: Joi.string().valid('todo', 'in_progress', 'done'),
    assignees: Joi.array().items(Joi.string()),
    deadline: Joi.date().allow(null),
    recurrence: Joi.object({
      type: Joi.string().valid('none', 'daily', 'weekly', 'monthly'),
      daysOfWeek: Joi.when('type', {
        is: 'weekly',
        then: Joi.array().items(Joi.number().integer().min(0).max(6)).min(1).required()
          .messages({ 'array.min': 'Select at least one weekday for weekly recurrence' }),
        otherwise: Joi.array().items(Joi.number().integer().min(0).max(6)).optional()
      }),
      dayOfMonth: Joi.when('type', {
        is: 'monthly',
        then: Joi.number().integer().min(1).max(31).required()
          .messages({ 'any.required': 'Day of month is required for monthly recurrence' }),
        otherwise: Joi.number().integer().min(1).max(31).allow(null).optional()
      })
    })
  }),

  addTimeEntry: Joi.object({
    date: Joi.date().required(),
    hours: Joi.number().min(0.25).max(24).required(),
    description: Joi.string().allow(''),
    billable: Joi.boolean()
  }),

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

  // Invoice schemas
  createInvoice: Joi.object({
    client: Joi.string().required(),
    project: Joi.string().allow(null, ''),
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

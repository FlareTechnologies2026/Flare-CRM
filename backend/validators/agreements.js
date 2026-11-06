const Joi = require('joi');

// Structural checks only (types, maximum lengths; unknown keys are stripped by validate()). Every field is optional here
// on purpose: the preview must accept a half-filled form, and the business rules ("this field is required", formats,
// date logic, money, the micro-enterprise guard) live in services/agreements/input.js so that preview and generation
// share them. Nothing here is HTML-sanitised: the PDF is not HTML and the legal text must keep &, < and quotes.
const str = (max) => Joi.string().max(max).allow('', null);
const flag = Joi.boolean().allow(null);
const whole = Joi.alternatives(Joi.number().integer().min(-1000000).max(1000000), Joi.string().max(10)).allow('', null);
const rupees = Joi.alternatives(Joi.number().min(0).max(100000000000), Joi.string().max(25)).allow('', null);
const objectId = Joi.string().hex().length(24);

const address = Joi.object({
  line1: str(200), line2: str(200), city: str(100), state: str(100), pin: str(12), country: str(60)
});

const vendor = Joi.object({
  name: str(200), type: str(20), address,
  contactPerson: str(120), email: str(200), phone: str(30),
  pan: str(15), gstRegistered: flag, gstin: str(20), registrationNo: str(30),
  msme: flag, udyam: str(30), signatoryName: str(120), signatoryDesignation: str(120)
});

const agreement = Joi.object({
  title: str(150), engagementType: str(20), effectiveDate: str(10), commencementDate: str(10),
  termType: str(20), durationMonths: whole, endDate: str(10),
  renewalType: str(20), renewalNoticeDays: whole, placeOfExecution: str(100),
  terminationNoticeDays: whole, subcontracting: flag, personalData: flag,
  nonSolicitation: flag, witnesses: flag, stampPaper: flag,
  liabilityCapType: str(10), liabilityCap: rupees
});

const scope = Joi.object({
  scope: str(8000),
  deliverables: Joi.array().max(40).items(Joi.object({ description: str(500), dueDate: str(10) })),
  acceptanceDays: whole, deemedAcceptance: flag,
  serviceLocation: str(200), sla: str(1500),
  goodsItems: str(2000), goodsDelivery: str(300),
  specialTerms: str(4000),
  dpCategories: str(1000), dpPurpose: str(1000), dpDuration: str(300), dpSecurity: str(1500)
});

const timing = { timingType: str(10), date: str(10), days: whole, from: str(15) };
const payment = Joi.object({
  structure: str(20),
  oneTime: Joi.object({ amount: rupees, ...timing }),
  recurring: Joi.object({
    amount: rupees, frequency: str(15), frequencyText: str(40), basis: str(15), ...timing,
    fromDay: whole, toDay: whole, toLast: flag, periods: whole, total: rupees, proRata: flag
  }),
  milestones: Joi.array().max(40).items(Joi.object({ title: str(150), description: str(600), dueDate: str(10), amount: rupees })),
  milestoneDays: whole,
  gstTreatment: str(20), invoiceRequired: flag,
  expensesReimbursable: flag, expenseConditions: str(1000),
  additionalConditions: str(1500)
});

const agreementInput = { vendor, agreement, scope, payment };

const previewAgreement = Joi.object(agreementInput);
const createAgreement = Joi.object({ ...agreementInput, supersedes: objectId });

const idParam = Joi.object({ id: objectId.required() });

const listAgreements = Joi.object({
  page: Joi.number().integer().min(1).max(100000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  search: Joi.string().max(100).allow(''),
  status: Joi.string().valid('generated', 'void')
});

const voidAgreement = Joi.object({ reason: Joi.string().trim().min(5).max(500).required() });

const updateCompanyProfile = Joi.object({
  legalName: str(200), brandName: str(100), cin: str(30), registeredOffice: str(400),
  letterheadLocation: str(100), website: str(100), founderName: str(100), founderDesignation: str(100),
  referencePrefix: Joi.string().max(10).pattern(/^[A-Za-z0-9]*$/).allow(''),
  noticesEmail: Joi.string().max(200).email({ tlds: { allow: false } }).allow(''),
  verified: Joi.boolean()
});

module.exports = { previewAgreement, createAgreement, listAgreements, voidAgreement, updateCompanyProfile, idParam };

// The rules of the Agreements module. Controllers stay thin and call these functions.
// Pipeline: form values -> normaliseInput + checkInput -> buildDocumentModel -> renderPdf (the only code that draws).
const mongoose = require('mongoose');
const Agreement = require('../../models/Agreement');
const AgreementCounter = require('../../models/AgreementCounter');
const CompanyProfile = require('../../models/CompanyProfile');
const { AppError } = require('../../middleware/errorHandler');
const { todayKey } = require('../../utils/istDate');
const input = require('./input');
const { buildDocumentModel, companySnapshot } = require('./model');
const { renderPdf } = require('./render');
const { formatINR } = require('./format');
const templates = require('./templates');

const PROFILE_ID = 'company';

const getProfile = () => CompanyProfile.findById(PROFILE_ID);

function profileStatus(profile) {
  return { exists: !!profile, complete: input.profileComplete(profile), verified: !!(profile && profile.verified) };
}

function config(profile) {
  return {
    templateVersion: templates.LATEST,
    legalReview: templates.latest().legalReview,
    profile: profileStatus(profile),
    currency: 'INR',
    vendorTypes: input.VENDOR_TYPES,
    // Core section counts (without optional clauses) of the latest template, for the hint under the vendor type
    formats: Object.fromEntries(input.AGREEMENT_FORMATS.map((f) => [f, { sections: templates.latest().coreSectionCount(f) }])),
    engagementTypes: input.ENGAGEMENT_TYPES,
    termTypes: input.TERM_TYPES,
    renewalTypes: input.RENEWAL_TYPES,
    paymentStructures: input.PAYMENT_STRUCTURES,
    frequencies: input.FREQUENCIES,
    bases: input.BASES,
    gstTreatments: input.GST_TREATMENTS,
    limits: input.LIMITS
  };
}

// Normalises and checks; the parse problems (a bad amount) come first, then the business rules.
function evaluate(raw, profile, now = new Date()) {
  const { input: normalised, problems } = input.normaliseInput(raw);
  const { issues, warnings } = input.checkInput(normalised, { profile, now });
  const seen = new Set();
  const all = [...problems, ...issues].filter((i) => (seen.has(i.field + i.message) ? false : seen.add(i.field + i.message)));
  return { input: normalised, issues: all, warnings, complete: all.length === 0 };
}

// Preview: persists nothing, uses no reference number. Incomplete input still renders, as a watermarked draft.
async function preview(raw, profile) {
  const ev = evaluate(raw, profile);
  const company = companySnapshot(profile);
  const model = buildDocumentModel({ input: ev.input, company, reference: 'DRAFT' });
  const { buffer, pages } = await renderPdf(model, { draft: !ev.complete });
  return { complete: ev.complete, issues: ev.issues, warnings: ev.warnings, pages, pdf: buffer.toString('base64') };
}

const STOP_WORDS = new Set(['PVT', 'PRIVATE', 'LTD', 'LIMITED', 'LLP', 'AND', 'THE', 'OPC', 'M/S', 'MS']);
function initialsOf(name) {
  const words = String(name).toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !STOP_WORDS.has(w));
  return (words.slice(0, 3).map((w) => w[0]).join('')) || 'XX';
}

// Atomic counter per calendar year (IST). A gap after a failed save is acceptable.
async function nextReference(vendorName, profile, now = new Date()) {
  const year = todayKey(now).slice(0, 4);
  const counter = await AgreementCounter.findOneAndUpdate({ _id: year }, { $inc: { seq: 1 } }, { upsert: true, new: true });
  return `${profile.referencePrefix}/VA/${initialsOf(vendorName)}/${year}/${String(counter.seq).padStart(3, '0')}`;
}

function amountSummary(inp) {
  const p = inp.payment;
  if (p.structure === 'one-time') return formatINR(p.oneTime.amountPaise);
  if (p.structure === 'recurring') {
    const unit = { monthly: 'month', quarterly: 'quarter' }[p.recurring.frequency] || p.recurring.frequencyText;
    return `${formatINR(p.recurring.amountPaise)} per ${unit}`;
  }
  const total = p.milestones.reduce((n, m) => n + m.amountPaise, 0);
  return `${formatINR(total)} in ${p.milestones.length} milestone${p.milestones.length === 1 ? '' : 's'}`;
}

const filenameOf = (reference) => `${reference.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`;

// Re-validates everything from scratch (a previous preview is never trusted), checks that the agreement really renders,
// then saves the small tracking record. Nothing else is stored: no PDF and no clause text.
async function generate({ raw, supersedes, user, now = new Date() }) {
  const profile = await getProfile();
  const ev = evaluate(raw, profile, now);
  if (!ev.complete) {
    const err = new AppError('Validation failed', 400);
    err.errors = ev.issues;
    throw err;
  }
  let previous = null;
  if (supersedes) {
    previous = await Agreement.findById(supersedes).select('version');
    if (!previous) throw new AppError('The agreement to revise was not found', 404);
  }
  const company = companySnapshot(profile);
  const reference = await nextReference(ev.input.vendor.name, profile, now);
  const model = buildDocumentModel({ input: ev.input, company, reference });
  await renderPdf(model, { draft: false }); // fails here, before any record exists, if the agreement cannot be drawn
  return Agreement.create({
    referenceNumber: reference,
    version: previous ? previous.version + 1 : 1,
    supersedes: previous ? previous._id : null,
    templateVersion: model.templateVersion,
    agreementFormat: model.format,
    input: ev.input,
    company,
    vendorName: ev.input.vendor.name,
    effectiveDate: ev.input.agreement.effectiveDate,
    amountSummary: amountSummary(ev.input),
    paymentArrangement: ev.input.payment.structure,
    createdBy: user._id
  });
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function list({ page = 1, limit = 20, search, status }) {
  const q = {};
  if (status) q.status = status;
  if (search) {
    const re = new RegExp(escapeRegex(search.trim()), 'i');
    q.$or = [{ vendorName: re }, { referenceNumber: re }];
  }
  const [data, total] = await Promise.all([
    Agreement.find(q).select('referenceNumber version supersedes status agreementFormat vendorName effectiveDate amountSummary paymentArrangement createdBy createdAt voidedAt')
      .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('createdBy', 'firstName lastName').lean(),
    Agreement.countDocuments(q)
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 } };
}

async function get(id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError('Agreement not found', 404);
  const doc = await Agreement.findById(id).populate('createdBy voidedBy', 'firstName lastName').lean();
  if (!doc) throw new AppError('Agreement not found', 404);
  return doc;
}

// Rebuilds the PDF of a saved agreement from its record: same template version, same company details, same values, and
// the creation date of the record, so the file is the same every time.
async function renderSaved(id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError('Agreement not found', 404);
  const rec = await Agreement.findById(id).select('referenceNumber templateVersion input company createdAt').lean();
  if (!rec) throw new AppError('Agreement not found', 404);
  const model = buildDocumentModel({ input: rec.input, company: rec.company, reference: rec.referenceNumber, templateVersion: rec.templateVersion });
  const { buffer } = await renderPdf(model, { draft: false, created: rec.createdAt });
  return { buffer, filename: filenameOf(rec.referenceNumber) };
}

// Soft: the record stays and its PDF can still be rebuilt. The reason is required.
async function voidAgreement({ id, reason, user }) {
  if (!mongoose.isValidObjectId(id)) throw new AppError('Agreement not found', 404);
  const done = await Agreement.findOneAndUpdate({ _id: id, status: 'generated' }, { status: 'void', voidedBy: user._id, voidedAt: new Date(), voidReason: reason }, { new: true }).select('referenceNumber status');
  if (done) return done;
  if (await Agreement.exists({ _id: id })) throw new AppError('This agreement is already void', 409);
  throw new AppError('Agreement not found', 404);
}

const PROFILE_FIELDS = ['legalName', 'brandName', 'cin', 'registeredOffice', 'letterheadLocation', 'website', 'founderName', 'founderDesignation', 'referencePrefix', 'noticesEmail'];

// Superadmin only (the route enforces it). Verification is explicit: it stays on only for a save that asks for it.
async function updateProfile({ body, user }) {
  const before = await getProfile();
  const set = { updatedBy: user._id };
  for (const f of PROFILE_FIELDS) if (body[f] !== undefined) set[f] = body[f];
  const update = { $set: set };
  if (body.verified === true) Object.assign(set, { verified: true, verifiedBy: user._id, verifiedAt: new Date() });
  else { set.verified = false; update.$unset = { verifiedBy: 1, verifiedAt: 1 }; }
  const after = await CompanyProfile.findOneAndUpdate({ _id: PROFILE_ID }, update, { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true });
  const changed = PROFILE_FIELDS.filter((f) => (before ? before[f] : undefined) !== after[f]);
  return { profile: after, changed, verified: after.verified };
}

const presentProfile = (profile) => (profile ? {
  ...Object.fromEntries(PROFILE_FIELDS.map((f) => [f, profile[f] || ''])),
  verified: !!profile.verified,
  verifiedAt: profile.verifiedAt || null,
  complete: input.profileComplete(profile)
} : null);

module.exports = { getProfile, profileStatus, config, evaluate, preview, generate, list, get, renderSaved, filenameOf, voidAgreement, updateProfile, presentProfile, initialsOf, nextReference, amountSummary, PROFILE_ID };

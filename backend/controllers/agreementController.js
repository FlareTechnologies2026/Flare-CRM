// Thin handlers for /api/agreements. The rules live in services/agreements.
// Audit entries and logs never contain vendor names, PAN, GSTIN, addresses or amounts.
const AuditLog = require('../models/AuditLog');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const agreements = require('../services/agreements');

const audit = (req, action, entityId, description, extra = {}) => AuditLog.log({
  user: req.user._id, action, entity: 'agreement', entityId, description, ipAddress: req.ip, ...extra
});

// One render at a time per user: the browser sends only the latest form state, so a second request while one is
// running is told to try again shortly rather than queued.
const rendering = new Set();

// @route GET /api/agreements/config
const getConfig = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: agreements.config(await agreements.getProfile()) });
});

// @route GET /api/agreements/company-profile
const getCompanyProfile = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: agreements.presentProfile(await agreements.getProfile()) });
});

// @route PUT /api/agreements/company-profile  (superadmin)
const updateCompanyProfile = asyncHandler(async (req, res) => {
  const { profile, changed, verified } = await agreements.updateProfile({ body: req.body, user: req.user });
  await audit(req, 'update', undefined, `Updated the company details used on agreements${verified ? ' and marked them verified' : ''}`, { metadata: { fields: changed, verified } });
  res.status(200).json({ success: true, data: agreements.presentProfile(profile) });
});

// @route POST /api/agreements/preview  (persists nothing, uses no reference number)
const previewAgreement = asyncHandler(async (req, res) => {
  const key = String(req.user._id);
  if (rendering.has(key)) {
    res.set('Retry-After', '1');
    throw new AppError('A preview is already being prepared. Try again in a moment.', 429);
  }
  rendering.add(key);
  try {
    const result = await agreements.preview(req.body, await agreements.getProfile());
    res.status(200).json({ success: true, data: result });
  } finally {
    rendering.delete(key);
  }
});

// @route POST /api/agreements
const createAgreement = asyncHandler(async (req, res) => {
  const { supersedes, ...raw } = req.body;
  const doc = await agreements.generate({ raw, supersedes, user: req.user });
  await audit(req, 'pdf_generated', doc._id, `Generated agreement ${doc.referenceNumber}`);
  res.status(201).json({ success: true, data: await agreements.get(doc._id) });
});

// @route GET /api/agreements
const listAgreements = asyncHandler(async (req, res) => {
  const { data, pagination } = await agreements.list(req.query);
  res.status(200).json({ success: true, data, pagination });
});

// @route GET /api/agreements/:id
const getAgreement = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await agreements.get(req.params.id) });
});

// @route GET /api/agreements/:id/pdf[?disposition=inline]  (the PDF is rebuilt from the saved record)
const getAgreementPdf = asyncHandler(async (req, res) => {
  const { buffer, filename } = await agreements.renderSaved(req.params.id);
  const inline = req.query.disposition === 'inline';
  await audit(req, 'read', req.params.id, `${inline ? 'Viewed' : 'Downloaded'} an agreement PDF`);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Length': String(buffer.length),
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename}"`,
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store'
  });
  res.status(200).send(buffer);
});

// @route POST /api/agreements/:id/void
const voidAgreement = asyncHandler(async (req, res) => {
  const doc = await agreements.voidAgreement({ id: req.params.id, reason: req.body.reason, user: req.user });
  await audit(req, 'status_change', doc._id, `Voided agreement ${doc.referenceNumber}`);
  res.status(200).json({ success: true, data: await agreements.get(doc._id) });
});

module.exports = { getConfig, getCompanyProfile, updateCompanyProfile, previewAgreement, createAgreement, listAgreements, getAgreement, getAgreementPdf, voidAgreement };

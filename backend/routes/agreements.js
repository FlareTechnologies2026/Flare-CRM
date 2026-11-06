const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const schemas = require('../validators/agreements');
const c = require('../controllers/agreementController');
const { AppError } = require('../middleware/errorHandler');

const router = express.Router();

router.use(protect);

// A render stays well under a second, but each preview is still CPU work: limit it per user, not per office IP.
const previewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => String(req.user._id),
  message: { success: false, message: 'Too many previews. Wait a moment and try again.' },
  standardHeaders: true,
  legacyHeaders: false
});

// Viewing or downloading rebuilds the PDF (a fraction of a second of work), so that is limited per user as well.
const pdfLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: (req) => String(req.user._id),
  message: { success: false, message: 'Too many downloads. Wait a moment and try again.' },
  standardHeaders: true,
  legacyHeaders: false
});

// The field length caps in the schemas keep a full agreement far below this; it stops a padded body early.
const MAX_BODY_BYTES = 256 * 1024;
const limitBody = (req, res, next) => (Number(req.headers['content-length'] || 0) > MAX_BODY_BYTES ? next(new AppError('The request is too large', 413)) : next());

// Fixed paths first, so they are never read as an :id
router.get('/config', checkPermission('agreements.view'), c.getConfig);
router.route('/company-profile')
  .get(checkPermission('agreements.view'), c.getCompanyProfile)
  .put(superadminOnly, validate(schemas.updateCompanyProfile), c.updateCompanyProfile);
router.post('/preview', checkPermission('agreements.create'), previewLimiter, limitBody, validate(schemas.previewAgreement), c.previewAgreement);

router.route('/')
  .get(checkPermission('agreements.view'), validate(schemas.listAgreements, 'query'), c.listAgreements)
  .post(checkPermission('agreements.create'), limitBody, validate(schemas.createAgreement), c.createAgreement);

router.get('/:id', checkPermission('agreements.view'), validate(schemas.idParam, 'params'), c.getAgreement);
router.get('/:id/pdf', checkPermission('agreements.view'), pdfLimiter, validate(schemas.idParam, 'params'), c.getAgreementPdf);
router.post('/:id/void', checkPermission('agreements.delete'), validate(schemas.idParam, 'params'), validate(schemas.voidAgreement), c.voidAgreement);

module.exports = router;

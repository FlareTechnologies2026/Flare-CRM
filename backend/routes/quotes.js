const express = require('express');
const router = express.Router();
const { protect, checkPermission, optionalAuth, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getQuotes,
  getQuote,
  createQuote,
  updateQuote,
  createVersion,
  sendQuote,
  updateStatus,
  convertToProject,
  generatePDF,
  trackView,
  deleteQuote,
  getQuoteStats
} = require('../controllers/quoteController');

// Public route for tracking views
router.post('/:id/view', optionalAuth, trackView);

router.use(protect);

router.route('/')
  .get(checkPermission('quotes.view'), getQuotes)
  .post(checkPermission('quotes.create'), validate(schemas.createQuote), createQuote);

router.get('/stats', checkPermission('quotes.view'), getQuoteStats);

router.route('/:id')
  .get(checkPermission('quotes.view'), getQuote)
  .put(checkPermission('quotes.edit'), updateQuote)
  .delete(checkPermission('quotes.delete'), deleteQuote);

router.post('/:id/version', checkPermission('quotes.edit'), createVersion);
router.post('/:id/send', checkPermission('quotes.edit'), sendQuote);
router.put('/:id/status', checkPermission('quotes.edit'), updateStatus);
router.post('/:id/convert-to-project', checkPermission('quotes.edit'), checkPermission('projects.create'), convertToProject);
router.get('/:id/pdf', checkPermission('quotes.view'), generatePDF);

module.exports = router;

const express = require('express');
const router = express.Router();
const { protect, authorize, optionalAuth, superadminOnly } = require('../middleware/auth');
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
  .get(getQuotes)
  .post(authorize('admin', 'sales'), validate(schemas.createQuote), createQuote);

router.get('/stats', getQuoteStats);

router.route('/:id')
  .get(getQuote)
  .put(authorize('admin', 'sales'), updateQuote)
  .delete(superadminOnly, deleteQuote);

router.post('/:id/version', authorize('admin', 'sales'), createVersion);
router.post('/:id/send', authorize('admin', 'sales'), sendQuote);
router.put('/:id/status', updateStatus);
router.post('/:id/convert-to-project', authorize('admin', 'sales', 'project_manager'), convertToProject);
router.get('/:id/pdf', generatePDF);

module.exports = router;

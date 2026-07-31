const express = require('express');
const router = express.Router();
const { protect, authorize, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getInvoices,
  getInvoice,
  createInvoice,
  updateInvoice,
  sendInvoice,
  addPayment,
  markAsPaid,
  sendReminder,
  generatePDF,
  createRecurring,
  cancelInvoice,
  deleteInvoice,
  getInvoiceStats,
  getOverdueInvoices
} = require('../controllers/invoiceController');

router.use(protect);

router.route('/')
  .get(getInvoices)
  .post(authorize('admin', 'sales', 'project_manager'), validate(schemas.createInvoice), createInvoice);

router.get('/stats', getInvoiceStats);
router.get('/overdue', getOverdueInvoices);

router.route('/:id')
  .get(getInvoice)
  .put(authorize('admin', 'sales'), updateInvoice)
  .delete(superadminOnly, deleteInvoice);

router.post('/:id/send', authorize('admin', 'sales'), sendInvoice);
router.post('/:id/payments', authorize('admin', 'sales'), validate(schemas.addPayment), addPayment);
router.post('/:id/mark-paid', authorize('admin', 'sales'), markAsPaid);
router.post('/:id/reminder', authorize('admin', 'sales'), sendReminder);
router.get('/:id/pdf', generatePDF);
router.post('/:id/recurring', authorize('admin', 'sales'), createRecurring);
router.post('/:id/cancel', authorize('admin'), cancelInvoice);

module.exports = router;

const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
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
  .get(checkPermission('invoices.view'), getInvoices)
  .post(checkPermission('invoices.create'), validate(schemas.createInvoice), createInvoice);

router.get('/stats', checkPermission('invoices.view'), getInvoiceStats);
router.get('/overdue', checkPermission('invoices.view'), getOverdueInvoices);

router.route('/:id')
  .get(checkPermission('invoices.view'), getInvoice)
  .put(checkPermission('invoices.edit'), updateInvoice)
  .delete(checkPermission('invoices.delete'), deleteInvoice);

router.post('/:id/send', checkPermission('invoices.edit'), sendInvoice);
router.post('/:id/payments', checkPermission('invoices.edit'), validate(schemas.addPayment), addPayment);
router.post('/:id/mark-paid', checkPermission('invoices.edit'), markAsPaid);
router.post('/:id/reminder', checkPermission('invoices.edit'), sendReminder);
router.get('/:id/pdf', checkPermission('invoices.view'), generatePDF);
router.post('/:id/recurring', checkPermission('invoices.edit'), createRecurring);
router.post('/:id/cancel', checkPermission('invoices.delete'), cancelInvoice);

module.exports = router;

const express = require('express');
const router = express.Router();
const multer = require('multer');
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const { exportLimiter } = require('../middleware/rateLimiter');
const { AppError } = require('../middleware/errorHandler');
const { MAX_RECEIPT_BYTES, ALLOWED_CLIENT_TYPES, detectReceiptType, safeFilename } = require('../utils/expenseReceipt');
const {
  getExpenses,
  exportExpenses,
  getExpense,
  getReceipt,
  createExpense,
  updateExpense,
  deleteExpense,
  getCurrentCycleSummary,
  getBudgets,
  setBudget
} = require('../controllers/expenseController');
const {
  previewSettlement,
  executeSettlement,
  listSettlements,
  getSettlement,
  retryNotifications,
  recoverSettlement,
  reopenSettlement,
  reopenExpense,
  previewHide,
  hideExpenses,
  hideExpense,
  restoreExpense,
  listFinanceReports,
  sendFinanceReport
} = require('../controllers/expenseSettlementController');

const RECEIPT_TYPE_MESSAGE = 'Receipt must be a PDF, JPG or PNG file';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RECEIPT_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_CLIENT_TYPES.includes(file.mimetype)) return cb(null, true);
    cb(new Error(RECEIPT_TYPE_MESSAGE));
  }
});

// Runs after validate(): the receipt only ever comes from the uploaded file, never from the request body. The browser's
// mimetype can be spoofed, so the stored type is decided from the file's own bytes.
const attachReceipt = (req, res, next) => {
  if (req.file) {
    const detected = detectReceiptType(req.file.buffer);
    if (!detected) return next(new AppError('Receipt is not a valid PDF, JPG or PNG file', 400));
    req.receipt = {
      data: req.file.buffer.toString('base64'),
      contentType: detected.contentType,
      filename: safeFilename(req.file.originalname, detected.ext),
      size: req.file.size
    };
  }
  next();
};

router.use(protect);

router.route('/')
  .get(checkPermission('expenses.view'), validate(schemas.listExpenses, 'query'), getExpenses)
  .post(checkPermission('expenses.create'), upload.single('receipt'), validate(schemas.createExpense), attachReceipt, createExpense);

router.get('/export', checkPermission('reports.export'), exportLimiter, validate(schemas.listExpenses, 'query'), exportExpenses);
router.get('/current-cycle-summary', checkPermission('expenses.view'), getCurrentCycleSummary);
router.get('/budgets', checkPermission('expenses.view'), validate(schemas.budgetsQuery, 'query'), getBudgets);
router.put('/budgets/:category', superadminOnly, validate(schemas.budgetCategoryParams, 'params'), validate(schemas.setBudget), setBudget);

// Settlement and the Finance report: superadmin only. Static paths come before /:id.
router.get('/settlements/preview', superadminOnly, validate(schemas.settlementPreviewQuery, 'query'), previewSettlement);
router.route('/settlements')
  .get(superadminOnly, validate(schemas.settlementListQuery, 'query'), listSettlements)
  .post(superadminOnly, validate(schemas.executeSettlement), executeSettlement);
router.get('/settlements/:id', superadminOnly, getSettlement);
router.post('/settlements/:id/retry-notifications', superadminOnly, retryNotifications);
router.post('/settlements/:id/recover', superadminOnly, recoverSettlement);
router.post('/settlements/:id/reopen', superadminOnly, validate(schemas.reopenReason), reopenSettlement);
// Hide settled expenses from the superadmin's list (housekeeping; settlement itself is untouched).
router.get('/hidden/preview', superadminOnly, validate(schemas.hidePreviewQuery, 'query'), previewHide);
router.post('/hidden', superadminOnly, validate(schemas.hideRange), hideExpenses);
router.get('/finance-reports', superadminOnly, listFinanceReports);
router.post('/finance-reports/send', superadminOnly, sendFinanceReport);
router.post('/:id/reopen', superadminOnly, validate(schemas.reopenReason), reopenExpense);
router.post('/:id/hide', superadminOnly, validate(schemas.reopenReason), hideExpense);
router.post('/:id/restore', superadminOnly, restoreExpense);

router.get('/:id/receipt', checkPermission('expenses.view'), getReceipt);

router.route('/:id')
  .get(checkPermission('expenses.view'), getExpense)
  .put(checkPermission('expenses.edit'), upload.single('receipt'), validate(schemas.updateExpense), attachReceipt, updateExpense)
  .delete(checkPermission('expenses.delete'), validate(schemas.deleteExpense), deleteExpense);

module.exports = router;

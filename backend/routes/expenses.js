const express = require('express');
const router = express.Router();
const multer = require('multer');
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const { AppError } = require('../middleware/errorHandler');
const {
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  getCurrentCycleSummary,
  getSnacksBudgetInfo,
  getPreviousCycleInfo,
  clearPreviousCycle
} = require('../controllers/expenseController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 300 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only PDF files are allowed for receipts'));
  }
});

const attachReceipt = (req, res, next) => {
  if (req.file) {
    // Mimetype is client-supplied and can be spoofed, so also verify the actual
    // file bytes are a PDF before trusting it.
    const isPdf = req.file.buffer.slice(0, 5).toString('latin1') === '%PDF-';
    if (!isPdf) {
      return next(new AppError('Receipt is not a valid PDF file', 400));
    }
    req.body.receipt = {
      data: req.file.buffer.toString('base64'),
      contentType: req.file.mimetype,
      filename: req.file.originalname,
      size: req.file.size
    };
  }
  next();
};

router.use(protect);

router.route('/')
  .get(checkPermission('expenses.view'), getExpenses)
  .post(checkPermission('expenses.create'), upload.single('receipt'), attachReceipt, validate(schemas.createExpense), createExpense);

router.get('/current-cycle-summary', checkPermission('expenses.view'), getCurrentCycleSummary);
router.get('/snacks-budget', checkPermission('expenses.view'), getSnacksBudgetInfo);
router.get('/previous-cycle', superadminOnly, getPreviousCycleInfo);
router.post('/clear-previous-cycle', superadminOnly, clearPreviousCycle);

router.route('/:id')
  .get(checkPermission('expenses.view'), getExpense)
  .put(checkPermission('expenses.edit'), upload.single('receipt'), attachReceipt, validate(schemas.updateExpense), updateExpense)
  .delete(checkPermission('expenses.delete'), deleteExpense);

module.exports = router;

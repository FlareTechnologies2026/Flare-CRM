const express = require('express');
const router = express.Router();
const multer = require('multer');
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  getCurrentCycleSummary
} = require('../controllers/expenseController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 250 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only image files are allowed for receipts'));
  }
});

const attachReceipt = (req, res, next) => {
  if (req.file) {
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

router.route('/:id')
  .get(checkPermission('expenses.view'), getExpense)
  .put(checkPermission('expenses.edit'), upload.single('receipt'), attachReceipt, validate(schemas.updateExpense), updateExpense)
  .delete(checkPermission('expenses.delete'), deleteExpense);

module.exports = router;

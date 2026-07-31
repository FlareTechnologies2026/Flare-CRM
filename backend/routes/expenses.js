const express = require('express');
const router = express.Router();
const { protect, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  getSettlement
} = require('../controllers/expenseController');

router.use(protect);

router.get('/settlement', getSettlement);

router.route('/')
  .get(getExpenses)
  .post(validate(schemas.createExpense), createExpense);

router.route('/:id')
  .get(getExpense)
  .put(validate(schemas.updateExpense), updateExpense)
  .delete(superadminOnly, deleteExpense);

module.exports = router;

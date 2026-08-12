const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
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

router.get('/settlement', checkPermission('expenses.view'), getSettlement);

router.route('/')
  .get(checkPermission('expenses.view'), getExpenses)
  .post(checkPermission('expenses.create'), validate(schemas.createExpense), createExpense);

router.route('/:id')
  .get(checkPermission('expenses.view'), getExpense)
  .put(checkPermission('expenses.edit'), validate(schemas.updateExpense), updateExpense)
  .delete(superadminOnly, deleteExpense);

module.exports = router;

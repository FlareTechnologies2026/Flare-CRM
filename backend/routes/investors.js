const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getInvestors,
  getInvestor,
  createInvestor,
  updateInvestor,
  addActivity,
  deleteInvestor,
  getEmailActivity
} = require('../controllers/investorController');

router.use(protect);

// Investors share the Leads permissions: they are managed in the same "Leads and Investors" section.
router.route('/')
  .get(checkPermission('leads.view'), getInvestors)
  .post(checkPermission('leads.create'), validate(schemas.createInvestor), createInvestor);

router.route('/:id')
  .get(checkPermission('leads.view'), getInvestor)
  .put(checkPermission('leads.edit'), validate(schemas.updateInvestor), updateInvestor)
  .delete(checkPermission('leads.delete'), deleteInvestor);

router.get('/:id/email-activity', checkPermission('leads.view'), getEmailActivity);
router.post('/:id/activities', checkPermission('leads.edit'), addActivity);

module.exports = router;

const express = require('express');
const router = express.Router();
const { protect, authorize, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getLeads,
  getLead,
  createLead,
  updateLead,
  updateLeadStage,
  addActivity,
  convertToClient,
  deleteLead,
  getLeadStats
} = require('../controllers/leadController');

router.use(protect);

router.route('/')
  .get(getLeads)
  .post(validate(schemas.createLead), createLead);

router.get('/stats', getLeadStats);

router.route('/:id')
  .get(getLead)
  .put(updateLead)
  .delete(superadminOnly, deleteLead);

router.put('/:id/stage', validate(schemas.updateLeadStage), updateLeadStage);
router.post('/:id/activities', addActivity);
router.post('/:id/convert', convertToClient);

module.exports = router;

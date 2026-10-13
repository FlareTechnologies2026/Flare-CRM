const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getLeads,
  getLead,
  createLead,
  updateLead,
  updateLeadStage,
  addActivity,
  addDocumentation,
  updateDocumentation,
  deleteDocumentation,
  convertToClient,
  deleteLead,
  getLeadStats,
  bulkAssignCategory,
  getEmailActivity
} = require('../controllers/leadController');

router.use(protect);

router.route('/')
  .get(checkPermission('leads.view'), getLeads)
  .post(checkPermission('leads.create'), validate(schemas.createLead), createLead);

router.get('/stats', checkPermission('leads.view'), getLeadStats);
router.patch('/bulk-category', checkPermission('leads.edit'), validate(schemas.bulkLeadCategory), bulkAssignCategory);

router.route('/:id')
  .get(checkPermission('leads.view'), getLead)
  .put(checkPermission('leads.edit'), validate(schemas.updateLead), updateLead)
  .delete(checkPermission('leads.delete'), deleteLead);

router.put('/:id/stage', checkPermission('leads.edit'), validate(schemas.updateLeadStage), updateLeadStage);
router.get('/:id/email-activity', checkPermission('leads.view'), getEmailActivity);
router.post('/:id/activities', checkPermission('leads.edit'), addActivity);

// Documentation and Links (reference links)
router.post('/:id/documentation', checkPermission('leads.edit'), validate(schemas.createLeadDocumentation), addDocumentation);
router.put('/:id/documentation/:docId', checkPermission('leads.edit'), validate(schemas.updateLeadDocumentation), updateDocumentation);
router.delete('/:id/documentation/:docId', checkPermission('leads.edit'), deleteDocumentation);
router.post('/:id/convert', checkPermission('leads.edit'), checkPermission('clients.create'), convertToClient);

module.exports = router;

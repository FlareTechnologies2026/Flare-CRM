const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const { receivePdf } = require('../services/documentFiles');
const {
  getLeads,
  getLead,
  createLead,
  updateLead,
  updateLeadStage,
  addActivity,
  updateActivity,
  deleteActivity,
  setFollowUp,
  dismissDuplicate,
  importLeads,
  getFlagCounts,
  addDocumentation,
  addDocumentationFile,
  addProposalFile,
  downloadDocumentationFile,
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
router.get('/flag-counts', checkPermission('leads.view'), getFlagCounts);
router.post('/import', checkPermission('leads.create'), validate(schemas.importLeads), importLeads);
router.patch('/bulk-category', checkPermission('leads.edit'), validate(schemas.bulkLeadCategory), bulkAssignCategory);

router.route('/:id')
  .get(checkPermission('leads.view'), getLead)
  .put(checkPermission('leads.edit'), validate(schemas.updateLead), updateLead)
  .delete(checkPermission('leads.delete'), deleteLead);

router.put('/:id/stage', checkPermission('leads.edit'), validate(schemas.updateLeadStage), updateLeadStage);
router.get('/:id/email-activity', checkPermission('leads.view'), getEmailActivity);
router.post('/:id/activities', checkPermission('leads.edit'), validate(schemas.leadActivity), addActivity);
router.put('/:id/activities/:activityId', checkPermission('leads.edit'), validate(schemas.updateLeadActivity), updateActivity);
router.delete('/:id/activities/:activityId', checkPermission('leads.edit'), deleteActivity);
router.post('/:id/duplicates/dismiss', checkPermission('leads.edit'), validate(schemas.dismissDuplicate), dismissDuplicate);
router.put('/:id/follow-up', checkPermission('leads.edit'), validate(schemas.leadFollowUp), setFollowUp);

// Documentation and Links (reference links and uploaded PDFs)
router.post('/:id/documentation', checkPermission('leads.edit'), validate(schemas.createLeadDocumentation), addDocumentation);
router.post('/:id/documentation/file', checkPermission('leads.edit'), receivePdf, validate(schemas.uploadDocumentationFile), addDocumentationFile);
router.post('/:id/proposal/file', checkPermission('leads.edit'), receivePdf, validate(schemas.uploadProposalFile), addProposalFile);
router.get('/:id/documentation/:docId/file', checkPermission('leads.view'), downloadDocumentationFile);
router.put('/:id/documentation/:docId', checkPermission('leads.edit'), validate(schemas.updateLeadDocumentation), updateDocumentation);
router.delete('/:id/documentation/:docId', checkPermission('leads.edit'), deleteDocumentation);
router.post('/:id/convert', checkPermission('leads.edit'), checkPermission('clients.create'), convertToClient);

module.exports = router;

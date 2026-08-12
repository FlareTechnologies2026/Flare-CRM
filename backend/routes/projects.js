const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getProjects,
  getProject,
  createProject,
  updateProject,
  addMilestone,
  updateMilestone,
  deleteMilestone,
  addTeamMember,
  updateTeamMember,
  removeTeamMember,
  addTimeEntry,
  deleteProject,
  getProjectStats,
  getProjectTimeline
} = require('../controllers/projectController');

router.use(protect);

router.route('/')
  .get(checkPermission('projects.view'), getProjects)
  .post(checkPermission('projects.create'), validate(schemas.createProject), createProject);

router.get('/stats', checkPermission('projects.view'), getProjectStats);

router.route('/:id')
  .get(checkPermission('projects.view'), getProject)
  .put(checkPermission('projects.edit'), updateProject)
  .delete(superadminOnly, deleteProject);

router.get('/:id/timeline', checkPermission('projects.view'), getProjectTimeline);

// Milestones
router.post('/:id/milestones', checkPermission('projects.edit'), validate(schemas.addMilestone), addMilestone);
router.put('/:id/milestones/:milestoneId', checkPermission('projects.edit'), updateMilestone);
router.delete('/:id/milestones/:milestoneId', checkPermission('projects.delete'), deleteMilestone);

// Team
router.post('/:id/team', checkPermission('projects.edit'), addTeamMember);
router.put('/:id/team/:memberId', checkPermission('projects.edit'), updateTeamMember);
router.delete('/:id/team/:memberId', checkPermission('projects.delete'), removeTeamMember);

// Time entries
router.post('/:id/time-entries', checkPermission('projects.edit'), validate(schemas.addTimeEntry), addTimeEntry);

module.exports = router;

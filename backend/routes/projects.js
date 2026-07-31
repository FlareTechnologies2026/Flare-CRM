const express = require('express');
const router = express.Router();
const { protect, authorize, superadminOnly } = require('../middleware/auth');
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
  .get(getProjects)
  .post(authorize('admin', 'project_manager', 'sales'), validate(schemas.createProject), createProject);

router.get('/stats', getProjectStats);

router.route('/:id')
  .get(getProject)
  .put(authorize('admin', 'project_manager'), updateProject)
  .delete(superadminOnly, deleteProject);

router.get('/:id/timeline', getProjectTimeline);

// Milestones
router.post('/:id/milestones', authorize('admin', 'project_manager'), validate(schemas.addMilestone), addMilestone);
router.put('/:id/milestones/:milestoneId', authorize('admin', 'project_manager'), updateMilestone);
router.delete('/:id/milestones/:milestoneId', authorize('admin', 'project_manager'), deleteMilestone);

// Team
router.post('/:id/team', authorize('admin', 'project_manager'), addTeamMember);
router.put('/:id/team/:memberId', authorize('admin', 'project_manager'), updateTeamMember);
router.delete('/:id/team/:memberId', authorize('admin', 'project_manager'), removeTeamMember);

// Time entries
router.post('/:id/time-entries', validate(schemas.addTimeEntry), addTimeEntry);

module.exports = router;

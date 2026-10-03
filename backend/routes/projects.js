const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getProjects,
  getProjectClients,
  getProject,
  createProject,
  updateProject,
  getCards,
  createCard,
  updateCard,
  deleteCard,
  addTeamMember,
  updateTeamMember,
  removeTeamMember,
  addTimeEntry,
  deleteProject,
  getProjectStats
} = require('../controllers/projectController');

router.use(protect);

router.route('/')
  .get(checkPermission('projects.view'), getProjects)
  .post(checkPermission('projects.create'), validate(schemas.createProject), createProject);

router.get('/stats', checkPermission('projects.view'), getProjectStats);
router.get('/clients', checkPermission('projects.view'), getProjectClients);

router.route('/:id')
  .get(checkPermission('projects.view'), getProject)
  .put(checkPermission('projects.edit'), updateProject)
  .delete(checkPermission('projects.delete'), deleteProject);

// Cards
router.get('/:id/cards', checkPermission('projects.view'), getCards);
router.post('/:id/cards', checkPermission('projects.edit'), validate(schemas.createCard), createCard);
router.put('/:id/cards/:cardId', checkPermission('projects.edit'), validate(schemas.updateCard), updateCard);
router.delete('/:id/cards/:cardId', checkPermission('projects.delete'), deleteCard);

// Team
router.post('/:id/team', checkPermission('projects.edit'), addTeamMember);
router.put('/:id/team/:memberId', checkPermission('projects.edit'), updateTeamMember);
router.delete('/:id/team/:memberId', checkPermission('projects.edit'), removeTeamMember);

// Time entries
router.post('/:id/time-entries', checkPermission('projects.edit'), validate(schemas.addTimeEntry), addTimeEntry);

module.exports = router;

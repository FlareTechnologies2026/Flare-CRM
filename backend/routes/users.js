const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getUsers,
  getUser,
  createUser,
  updateUser,
  deleteUser,
  getUserProjects,
  getUserAvailability,
  updateAvailability,
  getUsersByRole,
  getAvailableUsers,
  getAssignableUsers,
  getUserStats
} = require('../controllers/userController');

router.use(protect);

// Deliberately no checkPermission here — see comment on the controller function
router.get('/assignable', getAssignableUsers);

router.get('/available', checkPermission('users.view'), getAvailableUsers);
router.get('/stats', checkPermission('users.view'), getUserStats);
router.get('/by-role/:role', checkPermission('users.view'), getUsersByRole);

router.route('/')
  .get(checkPermission('users.view'), getUsers)
  .post(checkPermission('users.create'), validate(schemas.register), createUser);

router.route('/:id')
  .get(checkPermission('users.view'), getUser)
  .put(checkPermission('users.edit'), validate(schemas.updateUser), updateUser)
  .delete(checkPermission('users.delete'), deleteUser);

router.get('/:id/projects', checkPermission('users.view'), getUserProjects);
router.get('/:id/availability', checkPermission('users.view'), getUserAvailability);
router.put('/:id/availability', checkPermission('users.edit'), updateAvailability);

module.exports = router;

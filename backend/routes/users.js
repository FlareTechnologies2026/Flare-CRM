const express = require('express');
const router = express.Router();
const { protect, authorize, superadminOnly } = require('../middleware/auth');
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
  getUserStats
} = require('../controllers/userController');

router.use(protect);

router.get('/available', getAvailableUsers);
router.get('/stats', authorize('admin'), getUserStats);
router.get('/by-role/:role', getUsersByRole);

router.route('/')
  .get(getUsers)
  .post(superadminOnly, validate(schemas.register), createUser);

router.route('/:id')
  .get(getUser)
  .put(authorize('admin'), validate(schemas.updateUser), updateUser)
  .delete(superadminOnly, deleteUser);

router.get('/:id/projects', getUserProjects);
router.get('/:id/availability', getUserAvailability);
router.put('/:id/availability', updateAvailability);

module.exports = router;

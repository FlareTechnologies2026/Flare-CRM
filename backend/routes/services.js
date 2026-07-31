const express = require('express');
const router = express.Router();
const { protect, authorize, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getServices,
  getService,
  createService,
  updateService,
  deleteService,
  getActiveServices
} = require('../controllers/serviceController');

router.use(protect);

router.get('/active', getActiveServices);

router.route('/')
  .get(getServices)
  .post(authorize('admin'), validate(schemas.createService), createService);

router.route('/:id')
  .get(getService)
  .put(authorize('admin'), updateService)
  .delete(superadminOnly, deleteService);

module.exports = router;

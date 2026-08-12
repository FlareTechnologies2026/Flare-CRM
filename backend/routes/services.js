const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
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

// GET left ungated beyond protect — services catalog is needed by quote/invoice UIs
// for users who have quotes.* / invoices.* but not settings.view (flagged in audit)
router.get('/active', getActiveServices);

router.route('/')
  .get(getServices)
  .post(checkPermission('settings.manage'), validate(schemas.createService), createService);

router.route('/:id')
  .get(getService)
  .put(checkPermission('settings.manage'), updateService)
  .delete(superadminOnly, deleteService);

module.exports = router;

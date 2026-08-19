const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  getLeaves,
  getMyBalance,
  createLeave,
  updateLeaveStatus
} = require('../controllers/leaveController');

router.use(protect);

router.route('/')
  .get(checkPermission('leaves.view'), getLeaves)
  .post(checkPermission('leaves.create'), validate(schemas.createLeave), createLeave);

router.get('/balance', checkPermission('leaves.view'), getMyBalance);

router.patch('/:id/status', checkPermission('leaves.manage'), validate(schemas.updateLeaveStatus), updateLeaveStatus);

module.exports = router;

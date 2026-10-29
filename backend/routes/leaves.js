const express = require('express');
const router = express.Router();
const { protect, checkPermission, superadminOnly } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const c = require('../controllers/leaveController');

router.use(protect);

router.route('/')
  .get(checkPermission('leaves.view'), validate(schemas.listLeaves, 'query'), c.getLeaves)
  .post(checkPermission('leaves.create'), validate(schemas.createLeave), c.createLeave);

// Fixed paths first, so they are never read as an :id
router.get('/summary', checkPermission('leaves.view'), c.getSummary);
router.get('/balance', checkPermission('leaves.view'), validate(schemas.leaveBalanceQuery, 'query'), c.getMyBalance);
router.post('/preview', checkPermission('leaves.create'), validate(schemas.previewLeave), c.previewLeave);
router.route('/policy')
  .get(checkPermission('leaves.view'), c.getPolicy)
  .put(superadminOnly, validate(schemas.updateLeavePolicy), c.updatePolicy);
router.get('/notifications', checkPermission('leaves.manage'), c.getNotificationProblems);
router.post('/notifications/retry', superadminOnly, c.retryNotifications);

router.get('/:id', checkPermission('leaves.view'), c.getLeave);
router.patch('/:id/status', checkPermission('leaves.manage'), validate(schemas.updateLeaveStatus), c.updateLeaveStatus);
router.post('/:id/cancel', checkPermission('leaves.create'), validate(schemas.leaveReason), c.cancelLeave);
router.post('/:id/admin-cancel', checkPermission('leaves.override'), validate(schemas.leaveReasonRequired), c.adminCancelLeave);
router.delete('/:id', checkPermission('leaves.override'), validate(schemas.leaveReasonRequired), c.deleteLeave);

module.exports = router;

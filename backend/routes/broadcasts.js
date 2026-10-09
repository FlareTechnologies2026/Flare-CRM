const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { createBroadcast: createSchema, updateBroadcast: updateSchema } = require('../validators/broadcast');
const {
  getBroadcasts,
  getBroadcast,
  createBroadcast,
  updateBroadcast,
  deleteBroadcast,
  sendBroadcast,
  retryBroadcast,
  downloadAttachment
} = require('../controllers/broadcastController');

router.use(protect);

// Scheduling a future send additionally needs broadcasts.send; that is enforced in the service.
router.route('/')
  .get(checkPermission('broadcasts.view'), getBroadcasts)
  .post(checkPermission('broadcasts.create'), validate(createSchema), createBroadcast);

router.route('/:id')
  .get(checkPermission('broadcasts.view'), getBroadcast)
  .put(checkPermission('broadcasts.edit'), validate(updateSchema), updateBroadcast)
  .delete(checkPermission('broadcasts.delete'), deleteBroadcast);

router.post('/:id/send', checkPermission('broadcasts.send'), sendBroadcast);
router.post('/:id/retry', checkPermission('broadcasts.send'), retryBroadcast);
router.get('/:id/attachments/:attId', checkPermission('broadcasts.view'), downloadAttachment);

module.exports = router;

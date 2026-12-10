const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { createBroadcast: createSchema, updateBroadcast: updateSchema, previewRecipients: previewSchema } = require('../validators/broadcast');
const {
  getBroadcasts,
  getBroadcast,
  createBroadcast,
  updateBroadcast,
  deleteBroadcast,
  sendBroadcast,
  retryBroadcast,
  downloadAttachment,
  searchRecipients,
  matchingRecipients,
  previewRecipients
} = require('../controllers/broadcastController');

router.use(protect);

// Scheduling a future send additionally needs broadcasts.send; that is enforced in the service.
router.route('/')
  .get(checkPermission('broadcasts.view'), getBroadcasts)
  .post(checkPermission('broadcasts.create'), validate(createSchema), createBroadcast);

// Recipient picker. Declared before '/:id' so 'recipients' is not read as an id. Anyone who can build or send a
// broadcast can search the records they may email; the endpoints return only names, emails and ids.
const canPickRecipients = checkPermission('broadcasts.create', 'broadcasts.edit', 'broadcasts.send');
router.get('/recipients', canPickRecipients, searchRecipients);
router.get('/recipients/matching', canPickRecipients, matchingRecipients);
router.post('/recipients/preview', canPickRecipients, validate(previewSchema), previewRecipients);

router.route('/:id')
  .get(checkPermission('broadcasts.view'), getBroadcast)
  .put(checkPermission('broadcasts.edit'), validate(updateSchema), updateBroadcast)
  .delete(checkPermission('broadcasts.delete'), deleteBroadcast);

router.post('/:id/send', checkPermission('broadcasts.send'), sendBroadcast);
router.post('/:id/retry', checkPermission('broadcasts.send'), retryBroadcast);
router.get('/:id/attachments/:attId', checkPermission('broadcasts.view'), downloadAttachment);

module.exports = router;

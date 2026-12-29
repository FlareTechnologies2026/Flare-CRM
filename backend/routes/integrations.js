const express = require('express');
const router = express.Router();
const { protect, superadminOnly } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { trelloSyncLimiter } = require('../middleware/rateLimiter');
const trello = require('../controllers/trelloController');
const v = require('../validators/trello');

router.use(protect, superadminOnly);

// The status is readable while the sync is off (it says so); everything else needs it on.
router.get('/trello', trello.getStatus);
router.use('/trello', trello.requireEnabled);
router.post('/trello/boards/lookup', validate(v.lookup), trello.lookupBoard);
router.post('/trello/boards', validate(v.createLink), trello.createLink);
router.patch('/trello/boards/:id', validate(v.idParam, 'params'), validate(v.updateLink), trello.updateLink);
router.delete('/trello/boards/:id', validate(v.idParam, 'params'), trello.unlink);
router.put('/trello/members/:trelloMemberId', validate(v.memberParam, 'params'), validate(v.setMember), trello.setMember);
router.post('/trello/sync', trelloSyncLimiter, validate(v.empty), trello.syncNow);

module.exports = router;

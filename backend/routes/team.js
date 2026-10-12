const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const v = require('../validators/analytics');
const c = require('../controllers/teamController');

router.use(protect, checkPermission('team.view'));

router.get('/overview', validate(v.teamOverview, 'query'), c.getOverview);
router.get('/members', validate(v.teamMembers, 'query'), c.getMembers);
router.get('/members/:id', validate(v.teamMember, 'query'), c.getMember);

module.exports = router;

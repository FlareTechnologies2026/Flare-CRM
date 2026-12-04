const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const v = require('../validators/goals');
const c = require('../controllers/goalController');

// Company and team goals. Everyone signed in reads them; kpis.manage creates, edits and deletes them; the owner (or
// kpis.manage) checks in and closes (checked in the service).
router.use(protect);
const manage = checkPermission('kpis.manage');

router.get('/', validate(v.listQuery, 'query'), c.list);
router.get('/options', manage, c.options);
router.get('/:id', c.get);
router.post('/', manage, validate(v.create), c.create);
router.put('/:id', manage, validate(v.update), c.update);
router.delete('/:id', manage, c.remove);
router.post('/:id/check-ins', validate(v.checkIn), c.checkIn);
router.post('/:id/close', validate(v.close), c.close);

module.exports = router;

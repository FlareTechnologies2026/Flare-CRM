const express = require('express');
const router = express.Router();
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const v = require('../validators/clientKpis');
const c = require('../controllers/clientKpiController');

// Client KPIs. Reading needs clients.view; creating, editing and archiving need clients.edit; manual values are entered
// by the client's account manager or someone with clients.edit (checked in the service).
router.use(protect, checkPermission('clients.view'));
const manage = checkPermission('clients.edit');

router.get('/meta', c.meta);
router.get('/overview', checkPermission('reports.view'), c.overview);
router.get('/', validate(v.listQuery, 'query'), c.list);
router.get('/:id', c.detail);
router.post('/', manage, validate(v.create), c.create);
router.put('/:id', manage, validate(v.update), c.update);
router.post('/:id/archive', manage, c.archive);
router.post('/:id/unarchive', manage, c.unarchive);
router.post('/:id/entries', validate(v.entry), c.addEntry);

module.exports = router;

const { asyncHandler } = require('../middleware/errorHandler');
const goals = require('../services/goals');

// @route GET /api/goals?status=active|closed|all
exports.list = asyncHandler(async (req, res) => { res.json({ success: true, data: await goals.list(req.user, { status: req.query.status || 'active' }) }); });
// @route GET /api/goals/options   (kpis.manage: owners, KPIs and parent goals for the form)
exports.options = asyncHandler(async (req, res) => { res.json({ success: true, data: await goals.options() }); });
// @route GET /api/goals/:id
exports.get = asyncHandler(async (req, res) => { res.json({ success: true, data: await goals.get(req.user, req.params.id) }); });
// @route POST /api/goals   (kpis.manage)
exports.create = asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await goals.create(req.user, req.body) }); });
// @route PUT /api/goals/:id   (kpis.manage)
exports.update = asyncHandler(async (req, res) => { res.json({ success: true, data: await goals.update(req.user, req.params.id, req.body) }); });
// @route DELETE /api/goals/:id   (kpis.manage)
exports.remove = asyncHandler(async (req, res) => { res.json({ success: true, data: await goals.remove(req.user, req.params.id) }); });
// @route POST /api/goals/:id/check-ins   (the owner or kpis.manage, checked in the service)
exports.checkIn = asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await goals.checkIn(req.user, req.params.id, req.body) }); });
// @route POST /api/goals/:id/close   (the owner or kpis.manage, checked in the service)
exports.close = asyncHandler(async (req, res) => { res.json({ success: true, data: await goals.close(req.user, req.params.id, req.body) }); });

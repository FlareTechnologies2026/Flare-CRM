const { asyncHandler } = require('../middleware/errorHandler');
const clientKpis = require('../services/clientKpis');

// @route GET /api/client-kpis/meta
exports.meta = asyncHandler(async (req, res) => { res.json({ success: true, data: { metrics: clientKpis.publicCatalogue() } }); });
// @route GET /api/client-kpis?client=&archived=
exports.list = asyncHandler(async (req, res) => { res.json({ success: true, data: await clientKpis.listForClient(req.user, req.query.client, { archived: req.query.archived }) }); });
// @route GET /api/client-kpis/overview   (reports.view)
exports.overview = asyncHandler(async (req, res) => { res.json({ success: true, data: await clientKpis.overview() }); });
// @route GET /api/client-kpis/:id
exports.detail = asyncHandler(async (req, res) => { res.json({ success: true, data: await clientKpis.detail(req.user, req.params.id) }); });
// @route POST /api/client-kpis   (clients.edit)
exports.create = asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await clientKpis.create(req.user, req.body) }); });
// @route PUT /api/client-kpis/:id   (clients.edit)
exports.update = asyncHandler(async (req, res) => { res.json({ success: true, data: await clientKpis.update(req.user, req.params.id, req.body) }); });
// @route POST /api/client-kpis/:id/archive | /unarchive   (clients.edit)
exports.archive = asyncHandler(async (req, res) => { res.json({ success: true, data: await clientKpis.setArchived(req.user, req.params.id, true) }); });
exports.unarchive = asyncHandler(async (req, res) => { res.json({ success: true, data: await clientKpis.setArchived(req.user, req.params.id, false) }); });
// @route POST /api/client-kpis/:id/entries   (the account manager or clients.edit, checked in the service)
exports.addEntry = asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await clientKpis.addEntry(req.user, req.params.id, req.body) }); });

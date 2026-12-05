const { asyncHandler } = require('../middleware/errorHandler');
const monthlyReports = require('../services/monthlyReports');

// @route GET /api/monthly-reports?month=&kind=   (reports.view; employee reports also need kpis.view_all)
exports.list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await monthlyReports.list(req.user, { month: req.query.month || null, kind: req.query.kind || null }) });
});

// @route GET /api/monthly-reports/:id/pdf
exports.pdf = asyncHandler(async (req, res) => {
  const { buffer, filename } = await monthlyReports.pdfFor(req.user, req.params.id);
  const disposition = req.query.disposition === 'inline' ? 'inline' : 'attachment';
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${disposition}; filename="${filename}"`, 'Cache-Control': 'no-store' });
  res.send(buffer);
});

// @route POST /api/monthly-reports/:id/send   (reports.send)
exports.send = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await monthlyReports.sendReport(req.user, req.params.id) });
});

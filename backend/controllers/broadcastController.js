const mongoose = require('mongoose');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const broadcasts = require('../services/broadcasts');

// Reject malformed ids up front (404 rather than a Mongoose CastError further down).
const checkId = (id, name = 'Broadcast') => {
  if (!mongoose.isValidObjectId(id)) throw new AppError(`${name} not found`, 404);
};

// @desc    List broadcasts (no bodies) plus send-readiness info
// @route   GET /api/broadcasts
// @access  broadcasts.view
exports.getBroadcasts = asyncHandler(async (req, res) => {
  const [items, leadCount] = await Promise.all([broadcasts.list(), broadcasts.audienceEstimate()]);
  res.json({
    success: true,
    data: {
      items,
      emailConfigured: broadcasts.emailConfigured(),
      sender: broadcasts.getSenderConfig().email || null,
      leadCount
    }
  });
});

// @route   GET /api/broadcasts/:id
exports.getBroadcast = asyncHandler(async (req, res) => {
  checkId(req.params.id);
  res.json({ success: true, data: await broadcasts.get(req.params.id) });
});

// @route   POST /api/broadcasts
exports.createBroadcast = asyncHandler(async (req, res) => {
  const created = await broadcasts.create(req.user, req.body);
  res.status(201).json({ success: true, data: created });
});

// @route   PUT /api/broadcasts/:id
exports.updateBroadcast = asyncHandler(async (req, res) => {
  checkId(req.params.id);
  res.json({ success: true, data: await broadcasts.update(req.user, req.params.id, req.body) });
});

// @route   DELETE /api/broadcasts/:id
exports.deleteBroadcast = asyncHandler(async (req, res) => {
  checkId(req.params.id);
  await broadcasts.remove(req.user, req.params.id);
  res.json({ success: true, data: { deleted: true } });
});

// @desc    Broadcast now (bypasses the schedule). Sends what fits in the time budget; the scheduler finishes the rest.
// @route   POST /api/broadcasts/:id/send
exports.sendBroadcast = asyncHandler(async (req, res) => {
  checkId(req.params.id);
  res.json({ success: true, data: await broadcasts.sendNow(req.user, req.params.id) });
});

// @desc    Retry a failed broadcast / re-send only rejected recipients
// @route   POST /api/broadcasts/:id/retry
exports.retryBroadcast = asyncHandler(async (req, res) => {
  checkId(req.params.id);
  res.json({ success: true, data: await broadcasts.retry(req.user, req.params.id) });
});

// @desc    Download one attached file (always as a download, never rendered in the app's origin)
// @route   GET /api/broadcasts/:id/attachments/:attId
exports.downloadAttachment = asyncHandler(async (req, res) => {
  checkId(req.params.id);
  checkId(req.params.attId, 'Attachment');
  const file = await broadcasts.getAttachment(req.params.id, req.params.attId);
  res.set({
    'Content-Type': file.contentType,
    'Content-Length': String(file.data.length),
    'Content-Disposition': `attachment; filename="${file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'Cache-Control': 'private, no-store'
  });
  res.send(file.data);
});

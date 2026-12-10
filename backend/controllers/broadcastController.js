const mongoose = require('mongoose');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const broadcasts = require('../services/broadcasts');
const recipients = require('../services/broadcastRecipients');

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
      senders: broadcasts.BROADCAST_SENDERS,
      maxManualRecipients: recipients.MAX_MANUAL_RECIPIENTS,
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

// @desc    One page of selectable Leads or Investors for the recipient picker
// @route   GET /api/broadcasts/recipients?kind=lead|investor&search=&page=&limit=
exports.searchRecipients = asyncHandler(async (req, res) => {
  const kind = req.query.kind === 'investor' ? 'investor' : 'lead';
  res.json({ success: true, data: await recipients.searchRecipients({ kind, search: req.query.search, category: req.query.category, page: req.query.page, limit: req.query.limit }) });
});

// @desc    Everything matching the picker's current tab + search ("Select all" scope), capped
// @route   GET /api/broadcasts/recipients/matching?kind=&search=
exports.matchingRecipients = asyncHandler(async (req, res) => {
  const kind = req.query.kind === 'investor' ? 'investor' : 'lead';
  res.json({ success: true, data: await recipients.matchingRecipients({ kind, search: req.query.search, category: req.query.category }) });
});

// @desc    Live summary of a selection: unique count after de-duplication, and which manual addresses already
//          exist in Leads/Investors. Uses the same resolver as the real send.
// @route   POST /api/broadcasts/recipients/preview
exports.previewRecipients = asyncHandler(async (req, res) => {
  const { manualEmails = [], leadIds = [], investorIds = [], importedContacts = [] } = req.body || {};
  const normalized = [...new Set((manualEmails || []).map(recipients.normalizeEmail).filter(Boolean))].slice(0, 50);
  const result = await recipients.resolveSelection({ manualEmails: normalized, leadIds, investorIds, importedContacts });
  res.json({ success: true, data: { summary: result.summary, existingManual: result.existingManual, excluded: result.excluded.slice(0, 50) } });
});

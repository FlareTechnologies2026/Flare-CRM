// Thin handlers for the live status. The rules live in services/attendancePresence.js.
// Nothing is written to the audit log: it would become the history of statuses that is deliberately not kept.
const { asyncHandler } = require('../middleware/errorHandler');
const presence = require('../services/attendancePresence');

// @route   GET /api/attendance/live
const getLive = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await presence.getLive({ user: req.user }) });
});

// @route   PUT /api/attendance/status
const setStatus = asyncHandler(async (req, res) => {
  const { status, until, note } = req.body;
  await presence.setStatus({ user: req.user, status, until, note });
  res.status(200).json({ success: true, data: await presence.getLive({ user: req.user }) });
});

// @route   DELETE /api/attendance/status
const clearStatus = asyncHandler(async (req, res) => {
  await presence.clearStatus({ user: req.user });
  res.status(200).json({ success: true, data: await presence.getLive({ user: req.user }) });
});

module.exports = { getLive, setStatus, clearStatus };

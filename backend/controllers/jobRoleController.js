const { asyncHandler } = require('../middleware/errorHandler');
const jobRoles = require('../services/jobRoles');

// @desc    All job roles, with how many people and KPIs use each. Every signed-in user can read this: the names are shown
//          all over the app (sidebar, team, KPIs) and carry no access implications.
// @route   GET /api/admin/job-roles
exports.listJobRoles = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await jobRoles.listJobRoles() });
});

// @route   POST /api/admin/job-roles
exports.createJobRole = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await jobRoles.createJobRole(req.user, req.body) });
});

// @route   PUT /api/admin/job-roles/:key   (rename: only the display name changes)
exports.renameJobRole = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await jobRoles.renameJobRole(req.user, req.params.key, req.body) });
});

// @route   DELETE /api/admin/job-roles/:key   Body: { reassignTo } or { clear: true } when the job role is in use.
exports.removeJobRole = asyncHandler(async (req, res) => {
  const { reassignTo, clear } = req.body || {};
  res.json({ success: true, data: await jobRoles.removeJobRole(req.user, req.params.key, { reassignTo, clear }) });
});

const { asyncHandler } = require('../middleware/errorHandler');
const roles = require('../services/roles');

// @desc    All roles with how many people hold each
// @route   GET /api/admin/roles
// @access  users.view / users.create / users.edit (the lists people pick a role from)
exports.listRoles = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await roles.listRoles() });
});

// @route   POST /api/admin/roles   (superadmin)
exports.createRole = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await roles.createRole(req.user, req.body) });
});

// @route   PUT /api/admin/roles/:key   (superadmin)
exports.updateRole = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await roles.updateRole(req.user, req.params.key, req.body) });
});

// @route   DELETE /api/admin/roles/:key   (superadmin). Body: { reassignTo } when people still hold the role.
exports.removeRole = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await roles.removeRole(req.user, req.params.key, { reassignTo: req.body && req.body.reassignTo }) });
});

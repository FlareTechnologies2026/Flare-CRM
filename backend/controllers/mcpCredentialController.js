const { asyncHandler, AppError } = require('../middleware/errorHandler');
const User = require('../models/User');
const McpCredential = require('../models/McpCredential');
const McpAuditLog = require('../models/McpAuditLog');
const AuditLog = require('../models/AuditLog');
const { generateKey } = require('../utils/mcpKeys');

const present = (c) => ({
  id: c._id, user: c.user, label: c.label, prefix: c.prefix, scopes: c.scopes,
  expiresAt: c.expiresAt, revokedAt: c.revokedAt, lastUsedAt: c.lastUsedAt, createdAt: c.createdAt,
  status: c.revokedAt ? 'revoked' : c.expiresAt <= new Date() ? 'expired' : 'active'
});

// @route   GET /api/admin/mcp-credentials   (superadmin)
exports.list = asyncHandler(async (req, res) => {
  const rows = await McpCredential.find().sort({ createdAt: -1 }).limit(200).populate('user', 'firstName lastName email role');
  res.json({ success: true, data: rows.map(present) });
});

// @route   POST /api/admin/mcp-credentials   (superadmin). The key is returned once and never stored.
exports.issue = asyncHandler(async (req, res) => {
  const { userId, label, scopes, expiresInDays } = req.body;
  const target = await User.findById(userId);
  if (!target || !target.isActive) throw new AppError('That user was not found or is deactivated', 404);
  if (target.role === 'superadmin') throw new AppError('MCP keys cannot be issued for superadmin accounts', 400);
  if (target.isServiceAccount) throw new AppError('MCP keys are issued to people, not service accounts', 400);

  const { key, prefix, hash } = generateKey();
  const cred = await McpCredential.create({
    user: target._id, label, prefix, keyHash: hash, scopes,
    expiresAt: new Date(Date.now() + expiresInDays * 24 * 3600 * 1000), createdBy: req.user._id
  });
  AuditLog.log({
    user: req.user._id, action: 'create', entity: 'settings', entityId: cred._id,
    description: `Issued an MCP key "${label}" for ${target.email}`,
    metadata: { kind: 'mcp_credential', prefix, scopes, targetUser: String(target._id) }, ipAddress: req.ip
  });
  res.status(201).json({ success: true, data: { ...present(cred), key } });
});

// @route   POST /api/admin/mcp-credentials/:id/revoke   (superadmin)
exports.revoke = asyncHandler(async (req, res) => {
  const cred = await McpCredential.findById(req.params.id);
  if (!cred) throw new AppError('Key not found', 404);
  if (!cred.revokedAt) {
    cred.revokedAt = new Date();
    cred.revokedBy = req.user._id;
    await cred.save();
    AuditLog.log({
      user: req.user._id, action: 'update', entity: 'settings', entityId: cred._id,
      description: `Revoked MCP key "${cred.label}"`, metadata: { kind: 'mcp_credential', prefix: cred.prefix }, ipAddress: req.ip
    });
  }
  res.json({ success: true, data: present(cred) });
});

// @route   GET /api/admin/mcp-credentials/activity   (superadmin). Latest MCP door requests, newest first.
exports.activity = asyncHandler(async (req, res) => {
  const rows = await McpAuditLog.find().sort({ createdAt: -1 }).limit(100).populate('user', 'firstName lastName').lean();
  res.json({ success: true, data: rows });
});

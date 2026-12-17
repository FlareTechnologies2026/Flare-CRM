// Settings -> Trello (superadmin only). The work is in services/trello.
const AuditLog = require('../models/AuditLog');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const links = require('../services/trello/links');
const sync = require('../services/trello/sync');
const { enabled } = require('../services/trello/config');

const audit = (req, action, description, metadata = {}, entityId) => AuditLog.log({
  user: req.user._id, action, entity: 'settings', entityId, description, metadata: { kind: 'trello', ...metadata }, ipAddress: req.ip
});

exports.requireEnabled = (req, res, next) => next(enabled() ? undefined : new AppError('Trello sync is off', 503));

// @route GET /api/integrations/trello
exports.getStatus = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await links.status() });
});

// @route POST /api/integrations/trello/boards/lookup
exports.lookupBoard = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await links.lookup(req.body.url) });
});

// @route POST /api/integrations/trello/boards
exports.createLink = asyncHandler(async (req, res) => {
  const link = await links.createLink(req.body, req.user._id);
  await audit(req, 'create', `Linked Trello board "${link.name}"`, { trelloBoardId: link.trelloBoardId, doneListId: link.doneListId, client: link.client && link.client.id }, link.id);
  res.status(201).json({ success: true, data: link });
});

// @route PATCH /api/integrations/trello/boards/:id
exports.updateLink = asyncHandler(async (req, res) => {
  const link = await links.updateLink(req.params.id, req.body, req.user._id);
  await audit(req, 'update', `Changed the Trello board "${link.name}"`, { doneListId: link.doneListId, client: link.client && link.client.id }, link.id);
  res.json({ success: true, data: link });
});

// @route DELETE /api/integrations/trello/boards/:id   Stops tracking. Nothing that was recorded is deleted.
exports.unlink = asyncHandler(async (req, res) => {
  const link = await links.unlink(req.params.id, req.user._id);
  await audit(req, 'update', `Unlinked Trello board "${link.name}"`, { trelloBoardId: link.trelloBoardId }, link.id);
  res.json({ success: true, data: {} });
});

// @route PUT /api/integrations/trello/members/:trelloMemberId
exports.setMember = asyncHandler(async (req, res) => {
  const result = await links.setMember(req.params.trelloMemberId, req.body.user);
  const who = `Trello member @${result.member.username}`;
  await audit(req, 'update', result.user ? `Matched ${who} to ${result.user.name} (${result.credited} past completions credited)` : `Removed the match of ${who}`,
    { trelloMemberId: result.member.trelloMemberId, targetUser: result.user && result.user.id, credited: result.credited });
  res.json({ success: true, data: result });
});

// @route POST /api/integrations/trello/sync
exports.syncNow = asyncHandler(async (req, res) => {
  const result = await sync.reconcile();
  await audit(req, 'update', 'Ran the Trello sync', result);
  res.json({ success: true, data: result });
});

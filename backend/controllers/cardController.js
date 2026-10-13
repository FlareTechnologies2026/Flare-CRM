const BoardList = require('../models/BoardList');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { loadCardForUser, loadListForUser } = require('../services/boards/access');
const { audit } = require('../services/boards/activity');
const cards = require('../services/boards/cards');
const comments = require('../services/boards/comments');

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

// Resolve the card, its board and its list once per request.
const ctxFor = async (req, need = 'member') => {
  const { card, board } = await loadCardForUser(req.user, req.params.cardId, need);
  const list = await BoardList.findById(card.list);
  return { user: req.user, card, board, list };
};

// @route GET /api/cards/:cardId
exports.getCard = asyncHandler(async (req, res) => {
  const { card } = await loadCardForUser(req.user, req.params.cardId, 'view');
  const [full, feed] = await Promise.all([cards.loadFull(card._id), comments.feed({ card })]);
  const list = await BoardList.findById(card.list).select('name archivedAt').lean();
  ok(res, { card: full, list, feed });
});

exports.updateCard = asyncHandler(async (req, res) => {
  const ctx = await ctxFor(req);
  const { expectedUpdatedAt, ...body } = req.body;
  ok(res, await cards.updateCard({ ...ctx, body, expectedUpdatedAt }));
});

// @route POST /api/cards/:cardId/move
exports.moveCard = asyncHandler(async (req, res) => {
  const ctx = await ctxFor(req);
  const { list: targetList, board: targetBoard } = await loadListForUser(req.user, req.body.listId, 'member');
  if (req.body.boardId && String(targetBoard._id) !== String(req.body.boardId)) {
    throw new AppError('That list is not on the chosen board.', 400);
  }
  const result = await cards.moveCard({ user: req.user, card: ctx.card, board: ctx.board, targetList, targetBoard, body: req.body });
  ok(res, result);
});

exports.completeCard = asyncHandler(async (req, res) => ok(res, await cards.completeCard(await ctxFor(req))));
exports.reopenCard = asyncHandler(async (req, res) => ok(res, await cards.reopenCard(await ctxFor(req))));
exports.archiveCard = asyncHandler(async (req, res) => ok(res, await cards.archiveCard(await ctxFor(req))));
exports.restoreCard = asyncHandler(async (req, res) => ok(res, await cards.restoreCard(await ctxFor(req))));

// @route DELETE /api/cards/:cardId  (archived only)
exports.deleteCard = asyncHandler(async (req, res) => {
  const { card, board } = await loadCardForUser(req.user, req.params.cardId, 'delete');
  await cards.deleteCardPermanently(card);
  await audit(req, 'delete', 'card', card._id, `Permanently deleted card "${card.title}" from "${board.name}"`);
  ok(res, {});
});

// ----- checklists -----
exports.addChecklist = asyncHandler(async (req, res) => ok(res, await cards.addChecklist(await ctxFor(req), req.body.title), 201));
exports.updateChecklist = asyncHandler(async (req, res) => ok(res, await cards.updateChecklist(await ctxFor(req), req.params.checklistId, req.body.title)));
exports.deleteChecklist = asyncHandler(async (req, res) => ok(res, await cards.deleteChecklist(await ctxFor(req), req.params.checklistId)));
exports.addItem = asyncHandler(async (req, res) => ok(res, await cards.addItem(await ctxFor(req), req.params.checklistId, req.body.text), 201));
exports.updateItem = asyncHandler(async (req, res) => ok(res, await cards.updateItem(await ctxFor(req), req.params.checklistId, req.params.itemId, req.body, req.user)));
exports.deleteItem = asyncHandler(async (req, res) => ok(res, await cards.deleteItem(await ctxFor(req), req.params.checklistId, req.params.itemId)));

// ----- links -----
exports.addLink = asyncHandler(async (req, res) => ok(res, await cards.addLink(await ctxFor(req), req.body, req.user), 201));
exports.updateLink = asyncHandler(async (req, res) => ok(res, await cards.updateLink(await ctxFor(req), req.params.linkId, req.body)));
exports.deleteLink = asyncHandler(async (req, res) => ok(res, await cards.deleteLink(await ctxFor(req), req.params.linkId)));

// ----- comments & feed -----
exports.getFeed = asyncHandler(async (req, res) => {
  const { card } = await loadCardForUser(req.user, req.params.cardId, 'view');
  ok(res, await comments.feed({ card, before: req.query.before, includeActivity: req.query.activity !== '0' }));
});
exports.addComment = asyncHandler(async (req, res) => {
  const ctx = await ctxFor(req);
  ok(res, await comments.addComment({ ...ctx, body: req.body.body }), 201);
});
exports.editComment = asyncHandler(async (req, res) => {
  const ctx = await ctxFor(req);
  ok(res, await comments.editComment({ ...ctx, commentId: req.params.commentId, body: req.body.body }));
});
exports.deleteComment = asyncHandler(async (req, res) => {
  const ctx = await ctxFor(req);
  await comments.deleteComment({ ...ctx, commentId: req.params.commentId });
  ok(res, {});
});


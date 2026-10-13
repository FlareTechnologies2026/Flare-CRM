const BoardList = require('../models/BoardList');
const Card = require('../models/Card');
const CardComment = require('../models/CardComment');
const CardActivity = require('../models/CardActivity');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { loadBoardForUser, loadListForUser, assertBoardEditable, assertListEditable } = require('../services/boards/access');
const { resolvePosition } = require('../services/boards/positions');
const { logActivity, audit } = require('../services/boards/activity');
const cards = require('../services/boards/cards');

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

// @route POST /api/boards/:boardId/lists
exports.createList = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  const { name, completesCards, requireDueDate, beforeListId, afterListId } = req.body;
  const position = await resolvePosition(BoardList, { board: board._id, archivedAt: null },
    { beforeId: beforeListId || null, afterId: afterListId || null });
  const list = await BoardList.create({ board: board._id, name, position, completesCards: !!completesCards, requireDueDate: !!requireDueDate });
  await logActivity({ board, actor: req.user, type: 'list_created', data: { name } });
  ok(res, list, 201);
});

// @route PUT /api/lists/:listId
exports.updateList = asyncHandler(async (req, res) => {
  const { list, board } = await loadListForUser(req.user, req.params.listId, 'admin');
  assertBoardEditable(board);
  assertListEditable(list);
  const before = list.name;
  Object.assign(list, req.body);
  await list.save();
  if (req.body.name && req.body.name !== before) {
    await logActivity({ board, actor: req.user, type: 'list_renamed', data: { from: before, to: list.name } });
  }
  ok(res, list);
});

// @route POST /api/lists/:listId/move
exports.moveList = asyncHandler(async (req, res) => {
  const { list, board } = await loadListForUser(req.user, req.params.listId, 'admin');
  assertBoardEditable(board);
  assertListEditable(list);
  list.position = await resolvePosition(BoardList, { board: board._id, archivedAt: null },
    { beforeId: req.body.beforeListId || null, afterId: req.body.afterListId || null, movingId: list._id });
  await list.save();
  ok(res, list);
});

// @route POST /api/lists/:listId/archive | /restore
exports.archiveList = asyncHandler(async (req, res) => {
  const { list, board } = await loadListForUser(req.user, req.params.listId, 'admin');
  assertBoardEditable(board);
  if (!list.archivedAt) {
    list.archivedAt = new Date();
    list.archivedBy = req.user._id;
    await list.save();
    await logActivity({ board, actor: req.user, type: 'list_archived', data: { name: list.name } });
  }
  ok(res, list);
});

exports.restoreList = asyncHandler(async (req, res) => {
  const { list, board } = await loadListForUser(req.user, req.params.listId, 'admin');
  assertBoardEditable(board);
  if (list.archivedAt) {
    list.archivedAt = null;
    list.archivedBy = null;
    await list.save();
    await logActivity({ board, actor: req.user, type: 'list_restored', data: { name: list.name } });
  }
  ok(res, list);
});

// @route DELETE /api/lists/:listId  (archived only). Deletes the list's cards too; their CardCompletion rows stay.
exports.deleteList = asyncHandler(async (req, res) => {
  const { list, board } = await loadListForUser(req.user, req.params.listId, 'delete');
  if (!list.archivedAt) throw new AppError('Archive the list before deleting it.', 400);
  const cardIds = await Card.find({ list: list._id }).distinct('_id');
  await CardComment.deleteMany({ card: { $in: cardIds } });
  await CardActivity.deleteMany({ card: { $in: cardIds } });
  await Card.deleteMany({ list: list._id });
  await BoardList.deleteOne({ _id: list._id });
  await audit(req, 'delete', 'board', board._id, `Permanently deleted list "${list.name}" (${cardIds.length} cards) from "${board.name}"`);
  ok(res, {});
});

// @route POST /api/lists/:listId/cards
exports.createCard = asyncHandler(async (req, res) => {
  const { list, board } = await loadListForUser(req.user, req.params.listId, 'member');
  ok(res, await cards.createCard({ user: req.user, board, list, body: req.body }), 201);
});

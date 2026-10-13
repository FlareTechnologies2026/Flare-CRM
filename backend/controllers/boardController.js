const Board = require('../models/Board');
const BoardList = require('../models/BoardList');
const Card = require('../models/Card');
const CardComment = require('../models/CardComment');
const CardActivity = require('../models/CardActivity');
const Client = require('../models/Client');
const User = require('../models/User');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { escapeRegex } = require('../utils/helpers');
const { loadBoardForUser, assertBoardEditable, isLastAdmin, idOf } = require('../services/boards/access');
const { STEP } = require('../services/boards/positions');
const { logActivity, audit } = require('../services/boards/activity');
const { serializeCard } = require('../services/boards/cards');

const MEMBER_FIELDS = 'firstName lastName email avatar isActive role';

const DEFAULT_LISTS = [
  { name: 'To Do' },
  { name: 'In Progress', requireDueDate: true },
  { name: 'Done', completesCards: true }
];

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

const serializeBoard = (board, user) => {
  const b = board.toObject ? board.toObject() : board;
  const m = (b.members || []).find((x) => String(idOf(x.user)) === String(user._id));
  return {
    ...b,
    myRole: m ? m.role : null,
    starred: (user.starredBoards || []).some((id) => String(id) === String(b._id))
  };
};

// @route GET /api/boards?search=&client=&scope=mine|all&archived=0|1
exports.listBoards = asyncHandler(async (req, res) => {
  const { search, client, scope, archived } = req.query;
  const filter = { archivedAt: archived === '1' || archived === 'true' ? { $ne: null } : null };
  if (search) filter.name = new RegExp(escapeRegex(String(search).trim()), 'i');
  if (client) filter.client = client;
  if (scope === 'mine') filter['members.user'] = req.user._id;

  const boards = await Board.find(filter)
    .sort({ name: 1 })
    .populate('client', 'companyName')
    .populate('members.user', MEMBER_FIELDS)
    .lean();

  const boardIds = boards.map((b) => b._id);
  const archivedLists = await BoardList.find({ board: { $in: boardIds }, archivedAt: { $ne: null } }).distinct('_id');
  const now = new Date();
  const counts = await Card.aggregate([
    { $match: { board: { $in: boardIds }, doneAt: null, archivedAt: null, list: { $nin: archivedLists } } },
    { $group: { _id: '$board', open: { $sum: 1 }, overdue: { $sum: { $cond: [{ $and: [{ $ne: ['$deadline', null] }, { $lt: ['$deadline', now] }] }, 1, 0] } } } }
  ]);
  const byBoard = new Map(counts.map((c) => [String(c._id), c]));
  const starred = new Set((req.user.starredBoards || []).map(String));

  const data = boards.map((b) => {
    const c = byBoard.get(String(b._id));
    const mine = b.members.find((m) => String(idOf(m.user)) === String(req.user._id));
    return { ...b, openCards: c ? c.open : 0, overdueCards: c ? c.overdue : 0, myRole: mine ? mine.role : null, starred: starred.has(String(b._id)) };
  });
  ok(res, data);
});

// @route POST /api/boards
exports.createBoard = asyncHandler(async (req, res) => {
  const { name, description, client, color, lists } = req.body;
  if (client && !(await Client.exists({ _id: client }))) throw new AppError('Client not found', 400);

  const board = await Board.create({
    name, description, client: client || null, color,
    members: [{ user: req.user._id, role: 'admin', addedBy: req.user._id }],
    createdBy: req.user._id
  });
  const toCreate = lists !== undefined ? lists : DEFAULT_LISTS;
  if (toCreate.length) {
    await BoardList.insertMany(toCreate.map((l, i) => ({
      board: board._id, name: l.name, position: (i + 1) * STEP,
      completesCards: !!l.completesCards, requireDueDate: !!l.requireDueDate
    })));
  }
  await logActivity({ board, actor: req.user, type: 'board_created' });
  ok(res, serializeBoard(board, req.user), 201);
});

// @route GET /api/boards/:boardId
exports.getBoard = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'view');
  await board.populate([{ path: 'members.user', select: MEMBER_FIELDS }, { path: 'client', select: 'companyName' }]);

  const lists = await BoardList.find({ board: board._id, archivedAt: null }).sort({ position: 1, _id: 1 }).lean();
  const cards = await Card.find({ board: board._id, archivedAt: null, list: { $in: lists.map((l) => l._id) } })
    .sort({ position: 1, _id: 1 })
    .populate('assignees', 'firstName lastName email avatar isActive')
    .lean();

  ok(res, {
    board: serializeBoard(board, req.user),
    lists,
    cards: cards.map((c) => serializeCard(c, false))
  });
});

// @route GET /api/boards/by-legacy-project/:projectId
exports.byLegacyProject = asyncHandler(async (req, res) => {
  if (!/^[0-9a-fA-F]{24}$/.test(req.params.projectId)) throw new AppError('Board not found', 404);
  const board = await Board.findOne({ legacyProject: req.params.projectId }).select('_id');
  if (!board) throw new AppError('Board not found', 404);
  ok(res, { boardId: board._id });
});

// @route PUT /api/boards/:boardId
exports.updateBoard = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  if (req.body.client && !(await Client.exists({ _id: req.body.client }))) throw new AppError('Client not found', 400);
  Object.assign(board, req.body);
  await board.save();
  ok(res, serializeBoard(board, req.user));
});

// @route POST /api/boards/:boardId/archive | /restore
exports.archiveBoard = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  if (!board.archivedAt) {
    board.archivedAt = new Date();
    board.archivedBy = req.user._id;
    await board.save();
    await logActivity({ board, actor: req.user, type: 'board_archived' });
  }
  ok(res, serializeBoard(board, req.user));
});

exports.restoreBoard = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  if (board.archivedAt) {
    board.archivedAt = null;
    board.archivedBy = null;
    await board.save();
    await logActivity({ board, actor: req.user, type: 'board_restored' });
  }
  ok(res, serializeBoard(board, req.user));
});

// @route DELETE /api/boards/:boardId   (archived only; superadmin only)
// Order matters so an interrupted delete can be re-run: children first, the board last. CardCompletion is kept.
exports.deleteBoard = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'owner');
  if (!board.archivedAt) throw new AppError('Archive the board before deleting it.', 400);
  await CardComment.deleteMany({ board: board._id });
  await CardActivity.deleteMany({ board: board._id });
  await Card.deleteMany({ board: board._id });
  await BoardList.deleteMany({ board: board._id });
  await Board.deleteOne({ _id: board._id });
  await User.updateMany({ starredBoards: board._id }, { $pull: { starredBoards: board._id } });
  await audit(req, 'delete', 'board', board._id, `Permanently deleted board "${board.name}"`);
  ok(res, {});
});

// ----- members -----

// @route POST /api/boards/:boardId/members
exports.addMember = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  const target = await User.findById(req.body.user).select('isActive isServiceAccount');
  if (!target || !target.isActive) throw new AppError('User not found or deactivated', 400);
  if (board.members.some((m) => String(idOf(m.user)) === String(req.body.user))) {
    throw new AppError('That person is already on this board.', 400);
  }
  board.members.push({ user: req.body.user, role: req.body.role || 'member', addedBy: req.user._id });
  await board.save();
  await logActivity({ board, actor: req.user, type: 'member_added_to_board', data: { user: req.body.user } });
  await board.populate('members.user', MEMBER_FIELDS);
  ok(res, serializeBoard(board, req.user), 201);
});

// @route PUT /api/boards/:boardId/members/:userId
exports.updateMember = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  const m = board.members.find((x) => String(idOf(x.user)) === req.params.userId);
  if (!m) throw new AppError('Member not found', 404);
  if (req.body.role === 'member' && isLastAdmin(board, req.params.userId)) {
    throw new AppError('A board needs at least one admin.', 400);
  }
  m.role = req.body.role;
  await board.save();
  await board.populate('members.user', MEMBER_FIELDS);
  ok(res, serializeBoard(board, req.user));
});

// @route DELETE /api/boards/:boardId/members/:userId
exports.removeMember = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  const idx = board.members.findIndex((x) => String(idOf(x.user)) === req.params.userId);
  if (idx === -1) throw new AppError('Member not found', 404);
  if (isLastAdmin(board, req.params.userId)) throw new AppError('A board needs at least one admin.', 400);
  board.members.splice(idx, 1);
  await board.save();
  await logActivity({ board, actor: req.user, type: 'member_removed_from_board', data: { user: req.params.userId } });
  await audit(req, 'update', 'board', board._id, `Removed a member from board "${board.name}"`);
  await board.populate('members.user', MEMBER_FIELDS);
  ok(res, serializeBoard(board, req.user));
});

// ----- labels -----

exports.createLabel = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  if (board.labels.length >= 30) throw new AppError('A board can have at most 30 labels.', 400);
  board.labels.push({ name: req.body.name || '', color: req.body.color });
  await board.save();
  ok(res, board.labels, 201);
});

exports.updateLabel = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  const label = board.labels.id(req.params.labelId);
  if (!label) throw new AppError('Label not found', 404);
  if (req.body.name !== undefined) label.name = req.body.name;
  if (req.body.color !== undefined) label.color = req.body.color;
  await board.save();
  ok(res, board.labels);
});

exports.deleteLabel = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'admin');
  assertBoardEditable(board);
  const label = board.labels.id(req.params.labelId);
  if (!label) throw new AppError('Label not found', 404);
  label.deleteOne();
  await board.save();
  await Card.updateMany({ board: board._id, labels: req.params.labelId }, { $pull: { labels: label._id } });
  ok(res, board.labels);
});

// ----- stars -----

exports.star = asyncHandler(async (req, res) => {
  await loadBoardForUser(req.user, req.params.boardId, 'view');
  const u = await User.findById(req.user._id).select('starredBoards');
  if (u.starredBoards.length >= 50 && !u.starredBoards.some((id) => String(id) === req.params.boardId)) {
    throw new AppError('You can star at most 50 boards.', 400);
  }
  await User.updateOne({ _id: req.user._id }, { $addToSet: { starredBoards: req.params.boardId } });
  ok(res, { starred: true });
});

exports.unstar = asyncHandler(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $pull: { starredBoards: req.params.boardId } });
  ok(res, { starred: false });
});

// ----- activity & archived items -----

// @route GET /api/boards/:boardId/activity?before=<ISO>
exports.boardActivity = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'view');
  const limit = 30;
  const filter = { board: board._id };
  if (req.query.before) filter.createdAt = { $lt: new Date(req.query.before) };
  const rows = await CardActivity.find(filter).sort({ createdAt: -1 }).limit(limit + 1)
    .populate('actor', 'firstName lastName avatar').populate('card', 'title').lean();
  ok(res, { items: rows.slice(0, limit), hasMore: rows.length > limit });
});

// @route GET /api/boards/:boardId/archived?type=cards|lists&page=
exports.archivedItems = asyncHandler(async (req, res) => {
  const board = await loadBoardForUser(req.user, req.params.boardId, 'view');
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = 25;
  if (req.query.type === 'lists') {
    const filter = { board: board._id, archivedAt: { $ne: null } };
    const [items, total] = await Promise.all([
      BoardList.find(filter).sort({ archivedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      BoardList.countDocuments(filter)
    ]);
    return ok(res, { items, total, page, limit });
  }
  const filter = { board: board._id, archivedAt: { $ne: null } };
  if (req.query.q) filter.title = new RegExp(escapeRegex(String(req.query.q).trim()), 'i');
  const [items, total] = await Promise.all([
    Card.find(filter).sort({ archivedAt: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('assignees', 'firstName lastName avatar').lean(),
    Card.countDocuments(filter)
  ]);
  ok(res, { items: items.map((c) => serializeCard(c, false)), total, page, limit });
});

exports.DEFAULT_LISTS = DEFAULT_LISTS;

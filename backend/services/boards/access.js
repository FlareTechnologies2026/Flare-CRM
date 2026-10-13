const Board = require('../../models/Board');
const BoardList = require('../../models/BoardList');
const Card = require('../../models/Card');
const { AppError } = require('../../middleware/errorHandler');
const { isAdmin } = require('../../utils/scope');

// Board-level authorisation. Route-level checkPermission() covers the global boards.* keys; this adds the board role
// (admin / member) on top. The server is the authority: the UI only mirrors these rules.
//
//   view    boards.view                                  (every board is visible, D3)
//   member  boards.edit  + board member or isAdmin       (cards, checklists, comments, labels applied)
//   admin   boards.edit  + board admin  or isAdmin       (settings, members, labels, lists)
//   delete  boards.delete + board admin or isAdmin       (permanent delete of an archived card or list)
//   owner   superadmin only                              (permanent delete of an archived board)
const NEEDS = ['view', 'member', 'admin', 'delete', 'owner'];

const hasPerm = (user, perm) => user.role === 'superadmin' || (user.permissions || []).includes(perm);
const idOf = (v) => String((v && v._id) || v);

const boardRole = (board, user) => {
  const m = (board.members || []).find((x) => idOf(x.user) === String(user._id));
  return m ? m.role : null;
};
const isBoardAdmin = (board, user) => isAdmin(user) || boardRole(board, user) === 'admin';
const isBoardMember = (board, user) => isAdmin(user) || boardRole(board, user) !== null;

const can = (board, user, need) => {
  switch (need) {
    case 'view': return hasPerm(user, 'boards.view');
    case 'member': return hasPerm(user, 'boards.edit') && isBoardMember(board, user);
    case 'admin': return hasPerm(user, 'boards.edit') && isBoardAdmin(board, user);
    case 'delete': return hasPerm(user, 'boards.delete') && isBoardAdmin(board, user);
    case 'owner': return user.role === 'superadmin';
    default: return false;
  }
};

const DENIED = {
  view: 'You do not have permission to view boards.',
  member: 'You must be a member of this board to do that.',
  admin: 'Only board admins can do that.',
  delete: 'Only board admins with delete permission can do that.',
  owner: 'Only a superadmin can do that.'
};

const assertCan = (board, user, need) => {
  if (!NEEDS.includes(need)) throw new Error(`Unknown access need: ${need}`);
  if (!can(board, user, need)) throw new AppError(DENIED[need], 403);
};

const loadBoardForUser = async (user, boardId, need = 'view') => {
  const board = await Board.findById(boardId);
  if (!board) throw new AppError('Board not found', 404);
  assertCan(board, user, need);
  return board;
};

const loadListForUser = async (user, listId, need = 'member') => {
  const list = await BoardList.findById(listId);
  if (!list) throw new AppError('List not found', 404);
  const board = await loadBoardForUser(user, list.board, need);
  return { list, board };
};

const loadCardForUser = async (user, cardId, need = 'member') => {
  const card = await Card.findById(cardId);
  if (!card || !card.board) throw new AppError('Card not found', 404);
  const board = await loadBoardForUser(user, card.board, need);
  return { card, board };
};

/** Writes are refused on an archived board or list: restore it first. */
const assertBoardEditable = (board) => {
  if (board.archivedAt) throw new AppError('This board is archived. Restore it to make changes.', 400);
};
const assertListEditable = (list) => {
  if (list.archivedAt) throw new AppError('This list is archived. Restore it to make changes.', 400);
};

const isLastAdmin = (board, userId) => {
  const admins = board.members.filter((m) => m.role === 'admin');
  return admins.length === 1 && idOf(admins[0].user) === String(userId);
};

module.exports = {
  can, assertCan, hasPerm, boardRole, isBoardAdmin, isBoardMember, isLastAdmin, idOf,
  loadBoardForUser, loadListForUser, loadCardForUser, assertBoardEditable, assertListEditable
};

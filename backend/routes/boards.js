const express = require('express');
const { protect, checkPermission } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const v = require('../validators/boards');
const board = require('../controllers/boardController');
const list = require('../controllers/listController');
const card = require('../controllers/cardController');

// Fine-grained rules (board admin / member, archived state) are enforced in services/boards/access.js; these
// route-level checks are the global boards.* permissions.
const view = checkPermission('boards.view');
const edit = checkPermission('boards.edit');
const del = checkPermission('boards.delete');

const boards = express.Router();
boards.use(protect);
boards.route('/').get(view, board.listBoards).post(checkPermission('boards.create'), validate(v.createBoard), board.createBoard);
boards.get('/by-legacy-project/:projectId', view, board.byLegacyProject);
boards.route('/:boardId').get(view, board.getBoard).put(edit, validate(v.updateBoard), board.updateBoard).delete(del, board.deleteBoard);
boards.post('/:boardId/archive', edit, board.archiveBoard);
boards.post('/:boardId/restore', edit, board.restoreBoard);
boards.get('/:boardId/archived', view, board.archivedItems);
boards.get('/:boardId/activity', view, board.boardActivity);
boards.post('/:boardId/members', edit, validate(v.addMember), board.addMember);
boards.route('/:boardId/members/:userId').put(edit, validate(v.updateMember), board.updateMember).delete(edit, board.removeMember);
boards.post('/:boardId/labels', edit, validate(v.createLabel), board.createLabel);
boards.route('/:boardId/labels/:labelId').put(edit, validate(v.updateLabel), board.updateLabel).delete(edit, board.deleteLabel);
boards.route('/:boardId/star').post(view, board.star).delete(view, board.unstar);
boards.post('/:boardId/lists', edit, validate(v.createList), list.createList);

const lists = express.Router();
lists.use(protect);
lists.put('/:listId', edit, validate(v.updateList), list.updateList);
lists.delete('/:listId', del, list.deleteList);
lists.post('/:listId/move', edit, validate(v.moveList), list.moveList);
lists.post('/:listId/archive', edit, list.archiveList);
lists.post('/:listId/restore', edit, list.restoreList);
lists.post('/:listId/cards', edit, validate(v.createCard), list.createCard);

const cards = express.Router();
cards.use(protect);
cards.route('/:cardId').get(view, card.getCard).put(edit, validate(v.updateCard), card.updateCard).delete(del, card.deleteCard);
cards.post('/:cardId/move', edit, validate(v.moveCard), card.moveCard);
cards.post('/:cardId/complete', edit, card.completeCard);
cards.post('/:cardId/reopen', edit, card.reopenCard);
cards.post('/:cardId/archive', edit, card.archiveCard);
cards.post('/:cardId/restore', edit, card.restoreCard);
cards.post('/:cardId/checklists', edit, validate(v.checklist), card.addChecklist);
cards.route('/:cardId/checklists/:checklistId').put(edit, validate(v.checklist), card.updateChecklist).delete(edit, card.deleteChecklist);
cards.post('/:cardId/checklists/:checklistId/items', edit, validate(v.checklistItem), card.addItem);
cards.route('/:cardId/checklists/:checklistId/items/:itemId')
  .put(edit, validate(v.updateChecklistItem), card.updateItem).delete(edit, card.deleteItem);
cards.post('/:cardId/links', edit, validate(v.addLink), card.addLink);
cards.route('/:cardId/links/:linkId').put(edit, validate(v.updateLink), card.updateLink).delete(edit, card.deleteLink);
cards.route('/:cardId/comments').get(view, card.getFeed).post(edit, validate(v.comment), card.addComment);
cards.route('/:cardId/comments/:commentId').put(edit, validate(v.comment), card.editComment).delete(edit, card.deleteComment);

module.exports = { boards, lists, cards };

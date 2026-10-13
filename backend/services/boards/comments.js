const Card = require('../../models/Card');
const CardComment = require('../../models/CardComment');
const CardActivity = require('../../models/CardActivity');
const { AppError } = require('../../middleware/errorHandler');
const { assertBoardEditable, isBoardAdmin } = require('./access');

const PAGE = 20;

const addComment = async ({ user, card, board, body }) => {
  assertBoardEditable(board);
  if (card.archivedAt) throw new AppError('This card is archived. Restore it to comment.', 400);
  const comment = await CardComment.create({ card: card._id, board: board._id, author: user._id, body });
  await Card.updateOne({ _id: card._id }, { $inc: { commentCount: 1 } });
  return CardComment.findById(comment._id).populate('author', 'firstName lastName avatar').lean();
};

const loadOwn = async (commentId, cardId) => {
  const c = await CardComment.findOne({ _id: commentId, card: cardId });
  if (!c || c.deletedAt) throw new AppError('Comment not found', 404);
  return c;
};

const editComment = async ({ user, card, board, commentId, body }) => {
  assertBoardEditable(board);
  const c = await loadOwn(commentId, card._id);
  if (String(c.author) !== String(user._id)) throw new AppError('You can only edit your own comments.', 403);
  c.body = body;
  c.editedAt = new Date();
  await c.save();
  return CardComment.findById(c._id).populate('author', 'firstName lastName avatar').lean();
};

const deleteComment = async ({ user, card, board, commentId }) => {
  assertBoardEditable(board);
  const c = await loadOwn(commentId, card._id);
  if (String(c.author) !== String(user._id) && !isBoardAdmin(board, user)) {
    throw new AppError('You can only delete your own comments.', 403);
  }
  // updateOne: the body is blanked, which the schema's `required` would reject on save()
  await CardComment.updateOne({ _id: c._id }, { $set: { deletedAt: new Date(), body: '' } });
  await Card.updateOne({ _id: card._id, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
};

/** Comments and (optionally) activity merged newest-first. `before` is an ISO cursor. */
const feed = async ({ card, before, includeActivity = true }) => {
  const filter = { card: card._id };
  if (before) filter.createdAt = { $lt: new Date(before) };

  const [comments, activity] = await Promise.all([
    CardComment.find(filter).sort({ createdAt: -1 }).limit(PAGE + 1).populate('author', 'firstName lastName avatar').lean(),
    includeActivity
      ? CardActivity.find(filter).sort({ createdAt: -1 }).limit(PAGE + 1).populate('actor', 'firstName lastName avatar').lean()
      : []
  ]);
  const merged = [
    ...comments.map((c) => ({ kind: 'comment', ...c })),
    ...activity.map((a) => ({ kind: 'activity', ...a }))
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const items = merged.slice(0, PAGE);
  return { items, hasMore: merged.length > PAGE, nextBefore: items.length ? items[items.length - 1].createdAt : null };
};

module.exports = { addComment, editComment, deleteComment, feed };

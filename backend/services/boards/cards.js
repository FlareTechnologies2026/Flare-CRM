const mongoose = require('mongoose');
const Board = require('../../models/Board');
const BoardList = require('../../models/BoardList');
const Card = require('../../models/Card');
const CardCompletion = require('../../models/CardCompletion');
const CardComment = require('../../models/CardComment');
const CardActivity = require('../../models/CardActivity');
const { AppError } = require('../../middleware/errorHandler');
const { notifyCardAssignment } = require('../../utils/notifications');
const { computeNextOccurrenceDate } = require('./recurrence');
const { resolvePosition, nextEndPosition, STEP } = require('./positions');
const { logActivity } = require('./activity');
const { assertBoardEditable, assertListEditable, isBoardAdmin, idOf } = require('./access');

const USER_FIELDS = 'firstName lastName email avatar isActive';
const ids = (arr) => (arr || []).map((x) => String(idOf(x)));

// ---------- serialisation ----------

const populateCard = (q) => q
  .populate('assignees', USER_FIELDS)
  .populate('createdBy', 'firstName lastName')
  .populate('completedBy', 'firstName lastName');

const serializeCard = (c, full = true) => {
  const items = (c.checklists || []).flatMap((cl) => cl.items || []);
  const front = {
    _id: c._id,
    board: c.board,
    list: c.list,
    position: c.position,
    title: c.title,
    labels: c.labels || [],
    startDate: c.startDate || null,
    deadline: c.deadline || null,
    doneAt: c.doneAt || null,
    completedBy: c.completedBy || null,
    assignees: c.assignees || [],
    checklist: { done: items.filter((i) => i.done).length, total: items.length },
    linkCount: (c.links || []).length,
    commentCount: c.commentCount || 0,
    hasDescription: !!(c.description && c.description.trim()),
    recurrence: { type: (c.recurrence && c.recurrence.type) || 'none' },
    archivedAt: c.archivedAt || null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  };
  if (!full) return front;
  return {
    ...front,
    description: c.description || '',
    checklists: c.checklists || [],
    links: c.links || [],
    recurrence: c.recurrence || { type: 'none' },
    recurrenceSeriesId: c.recurrenceSeriesId || null,
    createdBy: c.createdBy || null
  };
};

const loadFull = async (cardId) => {
  const c = await populateCard(Card.findById(cardId)).lean();
  return c ? serializeCard(c, true) : null;
};

// ---------- validation helpers ----------

const assertAssigneesOnBoard = (board, assigneeIds) => {
  const members = new Set(ids(board.members.map((m) => m.user)));
  if (assigneeIds.some((id) => !members.has(String(id)))) {
    throw new AppError('Members must belong to this board. Add them to the board first.', 400);
  }
};

const assertLabelsOnBoard = (board, labelIds) => {
  const valid = new Set(ids(board.labels.map((l) => l._id)));
  if (labelIds.some((id) => !valid.has(String(id)))) {
    throw new AppError('One or more labels do not exist on this board.', 400);
  }
};

const assertCardEditable = (card, board, list) => {
  assertBoardEditable(board);
  if (list) assertListEditable(list);
  if (card.archivedAt) throw new AppError('This card is archived. Restore it to make changes.', 400);
};

const assertNotComplete = (card) => {
  if (card.doneAt) throw new AppError('This card is complete. Reopen it to edit it.', 400);
};

const notifyAssignees = (card, userIds, actor) => {
  userIds.forEach((userId) => {
    notifyCardAssignment({ cardId: card._id, userId, assignedBy: actor._id })
      .catch((err) => console.error('[notifications] Card assignment email failed:', err));
  });
};

// ---------- completion ----------

const recordCompletion = async (card) => {
  try {
    await CardCompletion.record(card, card.doneAt || new Date());
  } catch (err) {
    console.error('[kpi] Could not record card completion:', err.message);
  }
};

const spawnNextOccurrence = async (card, board, actor) => {
  if (!card.recurrence || !card.recurrence.type || card.recurrence.type === 'none') return null;
  // A reopen + re-complete must not spawn a second occurrence
  if (card.nextOccurrence && await Card.exists({ _id: card.nextOccurrence })) return null;

  const nextDate = computeNextOccurrenceDate(card.recurrence, card.doneAt || new Date());
  if (!nextDate) return null;
  if (card.deadline) {
    const src = new Date(card.deadline);
    nextDate.setHours(src.getHours(), src.getMinutes(), src.getSeconds(), src.getMilliseconds());
  }

  const lists = await BoardList.find({ board: board._id, archivedAt: null }).sort({ position: 1, _id: 1 }).lean();
  const target = lists.find((l) => !l.completesCards) || null;
  if (!target) return null;

  const newId = new mongoose.Types.ObjectId();
  // Claim the spawn atomically so a retry cannot create two.
  const claimed = await Card.findOneAndUpdate(
    { _id: card._id, nextOccurrence: card.nextOccurrence || { $in: [null] } },
    { $set: { nextOccurrence: newId } },
    { new: true }
  );
  if (!claimed) return null;

  const next = await Card.create({
    _id: newId,
    board: board._id,
    list: target._id,
    position: await nextEndPosition(Card, { board: board._id, list: target._id, archivedAt: null }),
    title: card.title,
    description: card.description,
    assignees: card.assignees,
    labels: card.labels,
    deadline: nextDate,
    checklists: (card.checklists || []).map((cl) => ({
      title: cl.title,
      position: cl.position,
      items: (cl.items || []).map((i) => ({ text: i.text, position: i.position, done: false }))
    })),
    links: (card.links || []).map((l) => ({ url: l.url, title: l.title, addedBy: l.addedBy })),
    recurrence: card.recurrence,
    recurrenceSeriesId: card.recurrenceSeriesId,
    createdBy: card.createdBy
  });
  await logActivity({ board, card: next, actor, type: 'card_created', data: { list: target.name, recurring: true } });
  notifyAssignees(next, ids(next.assignees), actor);
  return next;
};

// Side effects of a card reaching complete. Called only after the atomic doneAt transition succeeded.
const afterCompleted = async (card, board, actor) => {
  await recordCompletion(card);
  await logActivity({ board, card, actor, type: 'card_completed' });
  await spawnNextOccurrence(card, board, actor);
};

/** Atomically mark complete. Returns the updated doc, or null if it was already complete. */
const transitionToComplete = (cardId, actor) => Card.findOneAndUpdate(
  { _id: cardId, doneAt: null, archivedAt: null },
  { $set: { doneAt: new Date(), completedBy: actor._id } },
  { new: true }
);

// ---------- create ----------

const createCard = async ({ user, board, list, body }) => {
  assertBoardEditable(board);
  assertListEditable(list);
  if (list.requireDueDate && !body.deadline) {
    throw new AppError(`A due date is required for cards in "${list.name}".`, 400);
  }
  const assignees = body.assignees || [];
  const labels = body.labels || [];
  if (assignees.length) assertAssigneesOnBoard(board, assignees);
  if (labels.length) assertLabelsOnBoard(board, labels);

  const recurrence = body.recurrence || { type: 'none' };
  const card = await Card.create({
    board: board._id,
    list: list._id,
    position: await nextEndPosition(Card, { board: board._id, list: list._id, archivedAt: null }),
    title: body.title,
    description: body.description,
    assignees,
    labels,
    startDate: body.startDate || null,
    deadline: body.deadline || null,
    links: (body.links || []).map((l) => ({ ...l, addedBy: user._id })),
    recurrence,
    recurrenceSeriesId: recurrence.type && recurrence.type !== 'none' ? new mongoose.Types.ObjectId() : undefined,
    createdBy: user._id
  });
  await logActivity({ board, card, actor: user, type: 'card_created', data: { list: list.name } });
  notifyAssignees(card, ids(card.assignees), user);

  if (list.completesCards) {
    const done = await transitionToComplete(card._id, user);
    if (done) await afterCompleted(done, board, user);
  }
  return loadFull(card._id);
};

// ---------- update ----------

const sameIds = (a, b) => {
  const x = ids(a).sort();
  const y = ids(b).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

const updateCard = async ({ user, card, board, list, body, expectedUpdatedAt }) => {
  assertCardEditable(card, board, list);

  const keys = Object.keys(body);
  const onlyLabels = keys.length > 0 && keys.every((k) => k === 'labels');
  if (!onlyLabels) assertNotComplete(card);

  const $set = {};
  const events = [];

  if (body.title !== undefined && body.title !== card.title) {
    $set.title = body.title;
    events.push(['card_renamed', { from: card.title, to: body.title }]);
  }
  if (body.description !== undefined) $set.description = body.description;
  if (body.startDate !== undefined) $set.startDate = body.startDate;
  if (body.deadline !== undefined) {
    if (body.deadline === null && list && list.requireDueDate) {
      throw new AppError(`A due date is required for cards in "${list.name}".`, 400);
    }
    $set.deadline = body.deadline;
    events.push(['due_changed', { to: body.deadline }]);
  }

  let added = [];
  if (body.assignees !== undefined) {
    const before = ids(card.assignees);
    const after = ids(body.assignees);
    added = after.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !after.includes(id));
    if (added.length) assertAssigneesOnBoard(board, added);
    $set.assignees = body.assignees;
    if (added.length) events.push(['members_added', { users: added }]);
    if (removed.length) events.push(['members_removed', { users: removed }]);
  }
  if (body.labels !== undefined) {
    assertLabelsOnBoard(board, body.labels);
    if (!sameIds(card.labels, body.labels)) events.push(['labels_changed', {}]);
    $set.labels = body.labels;
  }
  if (body.recurrence !== undefined) {
    $set.recurrence = body.recurrence;
    if (body.recurrence.type && body.recurrence.type !== 'none' && !card.recurrenceSeriesId) {
      $set.recurrenceSeriesId = new mongoose.Types.ObjectId();
    }
  }

  if (!Object.keys($set).length) return loadFull(card._id);

  const filter = { _id: card._id };
  if (expectedUpdatedAt) filter.updatedAt = new Date(expectedUpdatedAt);
  const updated = await Card.findOneAndUpdate(filter, { $set }, { new: true, runValidators: true });
  if (!updated) throw new AppError('This card was changed by someone else. Refresh and try again.', 409);

  for (const [type, data] of events) await logActivity({ board, card: updated, actor: user, type, data });
  if (added.length) notifyAssignees(updated, added, user);
  return loadFull(card._id);
};

// ---------- move ----------

const moveCard = async ({ user, card, board, targetList, targetBoard, body }) => {
  assertCardEditable(card, board);
  assertBoardEditable(targetBoard);
  assertListEditable(targetList);

  const crossBoard = String(targetBoard._id) !== String(board._id);
  const deadline = body.deadline !== undefined ? body.deadline : card.deadline;
  if (targetList.requireDueDate && !deadline) {
    throw new AppError(`A due date is required for cards in "${targetList.name}".`, 400);
  }

  const $set = { list: targetList._id };
  const warnings = [];
  if (body.deadline !== undefined) $set.deadline = body.deadline;

  if (crossBoard) {
    const targetMembers = new Set(ids(targetBoard.members.map((m) => m.user)));
    const missing = ids(card.assignees).filter((id) => !targetMembers.has(id));
    if (missing.length) {
      if (body.addMissingMembers && isBoardAdmin(targetBoard, user)) {
        const now = new Date();
        await Board.updateOne({ _id: targetBoard._id }, {
          $push: { members: { $each: missing.map((u) => ({ user: u, role: 'member', addedAt: now, addedBy: user._id })) } }
        });
      } else {
        const err = new AppError('Some members of this card are not on the target board.', 409);
        err.errorCode = 'ASSIGNEES_NOT_ON_BOARD';
        throw err;
      }
    }
    // Labels are per board: keep those whose name and colour exist on the target, drop the rest.
    const src = new Map(board.labels.map((l) => [String(l._id), l]));
    const kept = [];
    for (const lid of ids(card.labels)) {
      const s = src.get(lid);
      const match = s && targetBoard.labels.find((t) => t.name === s.name && t.color === s.color);
      if (match) kept.push(match._id);
      else warnings.push('A label was dropped because it does not exist on the target board.');
    }
    $set.labels = kept;
    $set.board = targetBoard._id;
  }

  $set.position = await resolvePosition(
    Card,
    { board: targetBoard._id, list: targetList._id, archivedAt: null },
    { beforeId: body.beforeCardId, afterId: body.afterCardId, movingId: card._id }
  );

  const filter = { _id: card._id, archivedAt: null };
  if (body.expectedUpdatedAt) filter.updatedAt = new Date(body.expectedUpdatedAt);
  const moved = await Card.findOneAndUpdate(filter, { $set }, { new: true });
  if (!moved) throw new AppError('This card was changed by someone else. Refresh and try again.', 409);

  const listChanged = String(card.list) !== String(targetList._id);
  if (listChanged || crossBoard) {
    const fromList = await BoardList.findById(card.list).select('name').lean();
    const data = { fromList: fromList && fromList.name, toList: targetList.name };
    if (crossBoard) { data.fromBoard = board.name; data.toBoard = targetBoard.name; }
    await logActivity({ board: targetBoard, card: moved, actor: user, type: 'card_moved', data });
    if (crossBoard) await logActivity({ board, card: moved, actor: user, type: 'card_moved', data });
  }

  if (targetList.completesCards && !moved.doneAt) {
    const done = await transitionToComplete(moved._id, user);
    if (done) await afterCompleted(done, targetBoard, user);
  }
  return { card: await loadFull(moved._id), warnings: [...new Set(warnings)] };
};

// ---------- complete / reopen ----------

const completeCard = async ({ user, card, board, list }) => {
  assertCardEditable(card, board, list);
  const done = await transitionToComplete(card._id, user);
  if (done) await afterCompleted(done, board, user);
  return loadFull(card._id);
};

const reopenCard = async ({ user, card, board, list }) => {
  assertCardEditable(card, board, list);
  const allowed = isBoardAdmin(board, user) || ids(card.assignees).includes(String(user._id));
  if (!allowed) throw new AppError('Only board admins or members of this card can reopen it.', 403);
  const reopened = await Card.findOneAndUpdate(
    { _id: card._id, doneAt: { $ne: null } },
    { $set: { doneAt: null, completedBy: null } },
    { new: true }
  );
  if (reopened) {
    await CardCompletion.deleteOne({ card: card._id });
    await logActivity({ board, card, actor: user, type: 'card_reopened' });
  }
  return loadFull(card._id);
};

// ---------- archive / restore / delete ----------

const archiveCard = async ({ user, card, board, auto = false }) => {
  if (!auto) assertBoardEditable(board);
  const res = await Card.findOneAndUpdate(
    { _id: card._id, archivedAt: null },
    { $set: { archivedAt: new Date(), archivedBy: auto ? null : user._id } },
    { new: true }
  );
  if (res) {
    await logActivity({ board, card, actor: auto ? null : user, type: 'card_archived', data: auto ? { auto: true } : undefined });
  }
  return loadFull(card._id);
};

const restoreCard = async ({ user, card, board }) => {
  assertBoardEditable(board);
  const list = await BoardList.findById(card.list);
  if (!list || list.archivedAt) {
    throw new AppError('Restore the list this card was in first, or move the card to another list.', 400);
  }
  await Card.updateOne({ _id: card._id }, { $set: { archivedAt: null, archivedBy: null } });
  await logActivity({ board, card, actor: user, type: 'card_restored' });
  return loadFull(card._id);
};

/** Permanent. The CardCompletion row is kept: it is KPI history. */
const deleteCardPermanently = async (card) => {
  if (!card.archivedAt) throw new AppError('Archive the card before deleting it.', 400);
  await CardComment.deleteMany({ card: card._id });
  await CardActivity.deleteMany({ card: card._id });
  await Card.deleteOne({ _id: card._id });
};

// ---------- checklists ----------

const reposition = (arr) => arr.forEach((x, i) => { x.position = (i + 1) * STEP; });

// ctx = { card, board, list }. mutate(doc) edits the loaded document; whole-doc save raises VersionError (409) on a race.
const withEditableCard = async (ctx, mutate) => {
  assertCardEditable(ctx.card, ctx.board, ctx.list);
  assertNotComplete(ctx.card);
  const doc = await Card.findById(ctx.card._id);
  mutate(doc);
  await doc.save();
  return loadFull(ctx.card._id);
};

const addChecklist = (ctx, title) => withEditableCard(ctx, (doc) => {
  doc.checklists.push({ title: title || 'Checklist', position: (doc.checklists.length + 1) * STEP });
});

const updateChecklist = (ctx, checklistId, title) => withEditableCard(ctx, (doc) => {
  const cl = doc.checklists.id(checklistId);
  if (!cl) throw new AppError('Checklist not found', 404);
  cl.title = title;
});

const deleteChecklist = (ctx, checklistId) => withEditableCard(ctx, (doc) => {
  const cl = doc.checklists.id(checklistId);
  if (!cl) throw new AppError('Checklist not found', 404);
  cl.deleteOne();
});

const addItem = (ctx, checklistId, text) => withEditableCard(ctx, (doc) => {
  const cl = doc.checklists.id(checklistId);
  if (!cl) throw new AppError('Checklist not found', 404);
  cl.items.push({ text, position: (cl.items.length + 1) * STEP });
});

const updateItem = async (ctx, checklistId, itemId, body, user) => {
  let completedText = null;
  const res = await withEditableCard(ctx, (doc) => {
    const cl = doc.checklists.id(checklistId);
    const item = cl && cl.items.id(itemId);
    if (!item) throw new AppError('Checklist item not found', 404);
    if (body.text !== undefined) item.text = body.text;
    if (body.done !== undefined && body.done !== item.done) {
      item.done = body.done;
      item.doneAt = body.done ? new Date() : null;
      item.doneBy = body.done ? user._id : null;
      if (body.done) completedText = item.text;
    }
    if (body.move) {
      const i = cl.items.findIndex((x) => String(x._id) === String(itemId));
      const j = body.move === 'up' ? i - 1 : i + 1;
      if (j >= 0 && j < cl.items.length) {
        const [it] = cl.items.splice(i, 1);
        cl.items.splice(j, 0, it);
        reposition(cl.items);
      }
    }
  });
  if (completedText) {
    await logActivity({ board: ctx.board, card: ctx.card, actor: user, type: 'checklist_item_completed', data: { text: completedText } });
  }
  return res;
};

const deleteItem = (ctx, checklistId, itemId) => withEditableCard(ctx, (doc) => {
  const cl = doc.checklists.id(checklistId);
  const item = cl && cl.items.id(itemId);
  if (!item) throw new AppError('Checklist item not found', 404);
  item.deleteOne();
});

// ---------- links ----------

const addLink = async (ctx, link, user) => {
  const res = await withEditableCard(ctx, (doc) => { doc.links.push({ ...link, addedBy: user._id }); });
  await logActivity({ board: ctx.board, card: ctx.card, actor: user, type: 'link_added', data: { url: link.url } });
  return res;
};

const updateLink = (ctx, linkId, body) => withEditableCard(ctx, (doc) => {
  const l = doc.links.id(linkId);
  if (!l) throw new AppError('Link not found', 404);
  if (body.url !== undefined) l.url = body.url;
  if (body.title !== undefined) l.title = body.title;
});

const deleteLink = (ctx, linkId) => withEditableCard(ctx, (doc) => {
  const l = doc.links.id(linkId);
  if (!l) throw new AppError('Link not found', 404);
  l.deleteOne();
});

module.exports = {
  serializeCard, loadFull, populateCard,
  createCard, updateCard, moveCard, completeCard, reopenCard, archiveCard, restoreCard, deleteCardPermanently,
  addChecklist, updateChecklist, deleteChecklist, addItem, updateItem, deleteItem,
  addLink, updateLink, deleteLink,
  assertAssigneesOnBoard, notifyAssignees
};

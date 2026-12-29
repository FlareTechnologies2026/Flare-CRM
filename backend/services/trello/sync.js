// One-way sync from Trello to the CRM's completion ledger (CardCompletion). Nothing here writes to a Trello card.
//
// A card is done when it is in the board's Done list or its due date is ticked complete. Becoming done records a
// completion; a card that stops being done loses it, like reopening a CRM card. Cards that were already done when the
// board was linked are never counted. Webhooks keep this live, and reconcile() repairs whatever they missed.
const CardCompletion = require('../../models/CardCompletion');
const TrelloBoardLink = require('../../models/TrelloBoardLink');
const TrelloMemberLink = require('../../models/TrelloMemberLink');
const TrelloCard = require('../../models/TrelloCard');
const client = require('./client');
const { callbackUrl } = require('./config');

const CARD_ACTIONS = new Set([
  'createCard', 'copyCard', 'convertToCardFromCheckItem', 'emailCard', 'updateCard', 'moveCardToBoard', 'moveCardFromBoard',
  'deleteCard', 'addMemberToCard', 'removeMemberFromCard'
]);
const isTrelloId = (v) => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);
const shortError = (err) => (err && err.name === 'TrelloError' ? err.message : 'Unexpected error while syncing').slice(0, 200);

// One card at a time: two events for the same card must not read and write its mirror row at once.
const locks = new Map();
function withCardLock(cardId, fn) {
  const run = (locks.get(cardId) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  locks.set(cardId, tail);
  tail.then(() => { if (locks.get(cardId) === tail) locks.delete(cardId); });
  return run;
}

// ---------- when was it completed ----------

const listAfter = (action) => {
  const d = action.data || {};
  if (action.type === 'updateCard') return d.listAfter ? d.listAfter.id : null;
  return d.list ? d.list.id : null;
};
const tickAfter = (action) => {
  const d = action.data || {};
  return action.type === 'updateCard' && d.old && 'dueComplete' in d.old && d.card ? Boolean(d.card.dueComplete) : null;
};
const MOVES = new Set(['createCard', 'copyCard', 'convertToCardFromCheckItem', 'emailCard', 'moveCardToBoard', 'updateCard']);
const completesCard = (action, link) => MOVES.has(action.type) && (listAfter(action) === link.doneListId || tickAfter(action) === true);

// Replays the card's history to find when it last became done. Null when Trello has no record of it.
function completedAtFrom(actions, link) {
  let inDone = false;
  let ticked = false;
  let since = null;
  for (const a of [...actions].sort((x, y) => new Date(x.date) - new Date(y.date))) {
    const was = inDone || ticked;
    const list = listAfter(a);
    const tick = tickAfter(a);
    if (list) inDone = list === link.doneListId;
    if (tick !== null) ticked = tick;
    const is = inDone || ticked;
    if (is && !was) since = new Date(a.date);
    if (!is) since = null;
  }
  return since;
}

async function completionTime(link, card, action) {
  if (action && completesCard(action, link)) return { doneAt: new Date(action.date), backfilled: false };
  const exact = completedAtFrom(await client.getCardActions(card.id), link);
  return exact ? { doneAt: exact, backfilled: false } : { doneAt: new Date(card.dateLastActivity), backfilled: true };
}

// ---------- one card ----------

async function usersFor(memberIds) {
  if (!memberIds.length) return [];
  const rows = await TrelloMemberLink.find({ trelloMemberId: { $in: memberIds }, user: { $ne: null } }).select('user').lean();
  return rows.map((r) => r.user);
}

/**
 * Bring the CRM in line with one Trello card. `baseline` only fills the mirror: used when a board is linked or its Done
 * list changes, so that what is already finished is not counted. Returns 'recorded', 'reopened' or null.
 * The mirror is written last: if anything before it fails, the next reconcile sees the same change again.
 */
async function applyCard(link, card, { action = null, baseline = false, listClosed = null, boardClosed = false, now = new Date() } = {}) {
  const prev = await TrelloCard.findOne({ trelloCardId: card.id }).lean();
  const memberIds = card.idMembers || [];
  const assignees = await usersFor(memberIds);
  const moved = Boolean(prev) && (prev.idList !== card.idList || (prev.dueComplete && !card.dueComplete));
  let done = card.idList === link.doneListId || Boolean(card.dueComplete);
  let outcome = null;

  if (!done && prev && prev.done && !moved) {
    done = true; // only the Done-list setting changed
  } else if (!baseline && done && !(prev && prev.done)) {
    const { doneAt, backfilled } = await completionTime(link, card, action);
    if (doneAt >= link.trackedSince) {
      const isNew = await CardCompletion.recordTrello({
        cardId: card.id, boardId: link.trelloBoardId, boardName: link.name, url: card.url, title: card.name,
        memberIds, assignees, client: link.client, doneAt, deadline: card.due, backfilled
      });
      if (isNew) outcome = 'recorded';
    }
  } else if (!baseline && !done && prev && prev.done) {
    const { deletedCount } = await CardCompletion.deleteOne({ source: 'trello', 'trello.cardId': card.id });
    if (deletedCount) outcome = 'reopened';
  }

  await TrelloCard.updateOne(
    { trelloCardId: card.id },
    {
      $set: {
        link: link._id, client: link.client || null, name: card.name, url: card.url, due: card.due ? new Date(card.due) : null,
        dueComplete: Boolean(card.dueComplete), idList: card.idList, closed: Boolean(card.closed) || boardClosed,
        // a single-card event doesn't say whether the list is archived, so keep what the last reconcile saw
        listClosed: listClosed === null ? Boolean(prev && prev.idList === card.idList && prev.listClosed) : listClosed,
        done, memberIds, assignees, syncedAt: now
      }
    },
    { upsert: true }
  );
  return outcome;
}

// ---------- webhook ----------

/** Process one verified webhook payload. Errors are logged and shown on the board's link; reconcile repairs the rest. */
async function handleEvent(payload) {
  const action = payload && payload.action;
  const boardId = payload && payload.model && payload.model.id;
  const cardId = action && action.data && action.data.card && action.data.card.id;
  if (!action || !isTrelloId(boardId)) return { status: 'ignored' };
  const source = await TrelloBoardLink.findOne({ trelloBoardId: boardId, active: true }).lean();
  if (!source || !CARD_ACTIONS.has(action.type) || !isTrelloId(cardId) || Number.isNaN(Date.parse(action.date))) return { status: 'ignored' };

  try {
    const outcome = await withCardLock(cardId, async () => {
      const now = new Date();
      let card;
      try { card = await client.getCard(cardId); } catch (err) {
        if (err.status !== 404) throw err;
        await TrelloCard.deleteOne({ trelloCardId: cardId }); // deleted in Trello: its completion is kept
        return 'removed';
      }
      const link = card.idBoard === source.trelloBoardId ? source : await TrelloBoardLink.findOne({ trelloBoardId: card.idBoard, active: true }).lean();
      if (!link) {
        await TrelloCard.deleteOne({ trelloCardId: cardId }); // moved to a board that isn't tracked: same
        return 'removed';
      }
      return applyCard(link, card, { action, now });
    });
    await TrelloBoardLink.updateOne({ _id: source._id }, { $set: { lastEventAt: new Date() } });
    return { status: 'ok', outcome };
  } catch (err) {
    console.error(`[trello] Event ${action.type} for card ${cardId} failed: ${shortError(err)}`);
    await TrelloBoardLink.updateOne({ _id: source._id }, { $set: { lastEventAt: new Date(), lastSyncError: shortError(err) } });
    return { status: 'failed' };
  }
}

// ---------- whole board ----------

const saveMembers = (members) => Promise.all(members.map((m) => TrelloMemberLink.updateOne(
  { trelloMemberId: m.id },
  { $set: { trelloUsername: m.username, trelloFullName: m.fullName } },
  { upsert: true }
)));

/** Bring every card of a linked board in line. Returns { recorded, reopened, failed }. */
async function syncBoard(link, { baseline = false, board = null } = {}) {
  const startedAt = new Date();
  const snapshot = board || await client.getBoard(link.trelloBoardId);
  const doneList = snapshot.lists.find((l) => l.id === link.doneListId);
  await saveMembers(snapshot.members || []);
  await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { name: snapshot.name, url: snapshot.url, ...(doneList ? { doneListName: doneList.name } : {}) } });
  const current = { ...link, name: snapshot.name };

  const closedLists = new Set(snapshot.lists.filter((l) => l.closed).map((l) => l.id));
  const cards = await client.getBoardCards(link.trelloBoardId);
  const counts = { recorded: 0, reopened: 0, failed: 0 };
  for (const card of cards) {
    try {
      const outcome = await withCardLock(card.id, async () => {
        // a webhook updated this card after the list was fetched: what we hold is older, so leave it
        if (await TrelloCard.exists({ trelloCardId: card.id, syncedAt: { $gt: startedAt } })) return null;
        return applyCard(current, card, { baseline, listClosed: closedLists.has(card.idList), boardClosed: Boolean(snapshot.closed), now: startedAt });
      });
      if (outcome) counts[outcome] += 1;
    } catch (err) {
      counts.failed += 1;
      console.error(`[trello] Card ${card.id} could not be synced: ${shortError(err)}`);
    }
  }
  // Mirror rows only. Completions of deleted cards are kept.
  await TrelloCard.deleteMany({ link: link._id, trelloCardId: { $nin: cards.map((c) => c.id) }, syncedAt: { $lte: startedAt } });
  return { ...counts, doneListMissing: !doneList || doneList.closed };
}

/** Make sure Trello still calls us about this board. Throws when it can't be set up. */
async function ensureWebhook(link) {
  const callbackURL = callbackUrl();
  if (!callbackURL) throw new client.TrelloError('TRELLO_WEBHOOK_URL is not set');
  const matches = (w) => w.idModel === link.trelloBoardId && w.callbackURL === callbackURL;

  let hook = null;
  if (link.webhookId) {
    try { hook = await client.getWebhook(link.webhookId); } catch (err) { if (err.status !== 404) throw err; }
    if (hook && !matches(hook)) hook = null;
  }
  // Trello refuses a second webhook for the same board and address, so look for one we lost track of
  if (!hook) hook = (await client.listWebhooks()).find(matches) || await client.createWebhook({ boardId: link.trelloBoardId, callbackURL });
  if (!hook.active) hook = await client.enableWebhook(hook.id);
  await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { webhookId: hook.id, webhookActive: true } });
}

async function reconcileBoard(link) {
  const problems = [];
  let counts = { recorded: 0, reopened: 0, failed: 0 };
  try {
    const { doneListMissing, ...result } = await syncBoard(link);
    counts = result;
    if (doneListMissing) problems.push('The Done list no longer exists or is archived: choose another');
    if (counts.failed) problems.push(`${counts.failed} card${counts.failed === 1 ? '' : 's'} could not be synced`);
  } catch (err) {
    counts.failed += 1;
    problems.push(shortError(err));
  }
  try { await ensureWebhook(link); } catch (err) {
    problems.push(`Webhook: ${shortError(err)}`);
    await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { webhookActive: false } });
  }
  if (problems.length) console.error(`[trello] Board ${link.trelloBoardId}: ${problems.join('; ')}`);
  await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { lastSyncAt: new Date(), lastSyncError: problems.length ? problems.join('. ') : null } });
  return { ...counts, ok: problems.length === 0 };
}

let running = null;

/** Repair every active board, one after another (Trello's rate limit). Idempotent. A call during a run joins that run. */
function reconcile() {
  if (!running) {
    running = (async () => {
      const total = { boards: 0, recorded: 0, reopened: 0, failed: 0, boardsWithProblems: 0 };
      for (const link of await TrelloBoardLink.find({ active: true }).sort({ createdAt: 1 }).lean()) {
        const r = await reconcileBoard(link);
        total.boards += 1;
        total.recorded += r.recorded;
        total.reopened += r.reopened;
        total.failed += r.failed;
        if (!r.ok) total.boardsWithProblems += 1;
      }
      return total;
    })().finally(() => { running = null; });
  }
  return running;
}

module.exports = { handleEvent, reconcile, reconcileBoard, syncBoard, ensureWebhook, completedAtFrom, shortError };

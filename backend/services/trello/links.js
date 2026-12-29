// Settings -> Trello: which boards are synced, and which CRM user each Trello member is.
const CardCompletion = require('../../models/CardCompletion');
const TrelloBoardLink = require('../../models/TrelloBoardLink');
const TrelloMemberLink = require('../../models/TrelloMemberLink');
const TrelloCard = require('../../models/TrelloCard');
const Client = require('../../models/Client');
const User = require('../../models/User');
const { AppError } = require('../../middleware/errorHandler');
const client = require('./client');
const sync = require('./sync');
const { enabled } = require('./config');

const CLIENT_FIELDS = 'companyName displayName';

const linkView = (l) => ({
  id: String(l._id), trelloBoardId: l.trelloBoardId, name: l.name, url: l.url, doneListId: l.doneListId, doneListName: l.doneListName,
  client: l.client ? { id: String(l.client._id), name: l.client.displayName || l.client.companyName } : null,
  webhookActive: l.webhookActive, lastEventAt: l.lastEventAt, lastSyncAt: l.lastSyncAt, lastSyncError: l.lastSyncError
});
const findView = async (id) => linkView(await TrelloBoardLink.findById(id).populate('client', CLIENT_FIELDS).lean());

// Trello's own failures become a readable answer; anything else goes to the error handler.
const fromTrello = async (promise) => {
  try { return await promise; } catch (err) {
    if (err.name !== 'TrelloError') throw err;
    throw new AppError(err.status === 404 ? "That board wasn't found, or the Trello account the CRM uses can't see it." : `${err.message}. Try again in a minute.`, err.status === 404 ? 404 : 502);
  }
};

async function status() {
  const [links, members] = await Promise.all([
    TrelloBoardLink.find({ active: true }).populate('client', CLIENT_FIELDS).sort({ name: 1 }).lean(),
    TrelloMemberLink.find().populate('user', 'firstName lastName isActive').sort({ trelloFullName: 1 }).lean()
  ]);
  const mapped = members.filter((m) => m.user).map((m) => m.trelloMemberId);
  const unmappedCompletions = await CardCompletion.countDocuments({ source: 'trello', 'trello.memberIds': { $elemMatch: { $nin: mapped } } });
  return {
    enabled: enabled(),
    links: links.map(linkView),
    members: members.map((m) => ({
      trelloMemberId: m.trelloMemberId, username: m.trelloUsername, fullName: m.trelloFullName,
      user: m.user ? { id: String(m.user._id), name: `${m.user.firstName} ${m.user.lastName}`, isActive: m.user.isActive } : null
    })),
    unmappedCompletions
  };
}

const openLists = (board) => board.lists.filter((l) => !l.closed).map((l) => ({ id: l.id, name: l.name }));

async function lookup(url) {
  const match = /^https:\/\/(?:www\.)?trello\.com\/b\/([a-z0-9]{8,24})(?:[/?#]|$)/i.exec(url);
  if (!match) throw new AppError('Paste the address of a Trello board, like https://trello.com/b/abcd1234/name', 400);
  const board = await fromTrello(client.getBoard(match[1]));
  return {
    trelloBoardId: board.id, name: board.name, url: board.url, lists: openLists(board),
    alreadyLinked: Boolean(await TrelloBoardLink.exists({ trelloBoardId: board.id, active: true }))
  };
}

const findDoneList = (board, listId) => {
  const list = openLists(board).find((l) => l.id === listId);
  if (!list) throw new AppError("That list isn't on this board any more. Look the board up again.", 400);
  return list;
};

async function checkClient(id) {
  if (!id) return null;
  const found = await Client.findOne({ _id: id, isActive: true }).select('_id').lean();
  if (!found) throw new AppError('Choose an active client.', 400);
  return found._id;
}

async function activeLink(id) {
  const link = await TrelloBoardLink.findOne({ _id: id, active: true }).lean();
  if (!link) throw new AppError('Linked board not found', 404);
  return link;
}

// Note what is on the board now, so that finished work isn't counted. All of it must be read before tracking relies on it.
async function takeBaseline(link, board) {
  const { failed } = await fromTrello(sync.syncBoard(link, { baseline: true, board }));
  if (failed) throw new AppError("Some cards on this board couldn't be read. Try again in a minute.", 502);
}

async function createLink({ trelloBoardId, doneListId, client: clientId }, userId) {
  if (await TrelloBoardLink.exists({ trelloBoardId, active: true })) throw new AppError('This board is already linked.', 409);
  const clientRef = await checkClient(clientId);
  const board = await fromTrello(client.getBoard(trelloBoardId));
  const list = findDoneList(board, doneListId);

  // Inactive until the baseline is in place. A board that was unlinked before gets its old row back.
  const link = await TrelloBoardLink.findOneAndUpdate(
    { trelloBoardId, active: false },
    {
      $set: {
        name: board.name, url: board.url, doneListId: list.id, doneListName: list.name, client: clientRef, trackedSince: new Date(),
        lastSyncAt: null, lastEventAt: null, lastSyncError: null, updatedBy: userId
      },
      $setOnInsert: { createdBy: userId }
    },
    { upsert: true, new: true, lean: true }
  ).catch((err) => { throw err.code === 11000 ? new AppError('This board is already linked.', 409) : err; });
  await takeBaseline(link, board);
  await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { active: true, lastSyncAt: new Date() } });

  // Without the webhook the board still syncs daily, and each sync tries the webhook again
  try { await sync.ensureWebhook(link); } catch (err) {
    console.error(`[trello] Webhook for board ${trelloBoardId} could not be created: ${sync.shortError(err)}`);
    await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { webhookActive: false, lastSyncError: `Webhook: ${sync.shortError(err)}` } });
  }
  return findView(link._id);
}

async function updateLink(id, changes, userId) {
  const link = await activeLink(id);
  const set = { updatedBy: userId };
  if (changes.client !== undefined) set.client = await checkClient(changes.client);
  let board = null;
  if (changes.doneListId && changes.doneListId !== link.doneListId) {
    board = await fromTrello(client.getBoard(link.trelloBoardId));
    const list = findDoneList(board, changes.doneListId);
    set.doneListId = list.id;
    set.doneListName = list.name;
    // before the setting is saved, so that cards already in the new list never look newly finished
    await takeBaseline({ ...link, ...set }, board);
  }
  await TrelloBoardLink.updateOne({ _id: link._id }, { $set: set });
  // Open work follows the new client. Completions keep the client they were recorded with.
  if (set.client !== undefined) await TrelloCard.updateMany({ link: link._id }, { $set: { client: set.client } });
  return findView(link._id);
}

async function unlink(id, userId) {
  const link = await activeLink(id);
  await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { active: false, webhookActive: false, updatedBy: userId } });
  if (link.webhookId) {
    try {
      await client.deleteWebhook(link.webhookId);
      await TrelloBoardLink.updateOne({ _id: link._id }, { $set: { webhookId: null } });
    } catch (err) {
      // Harmless: events for a board that isn't linked are ignored
      if (err.status !== 404) console.error(`[trello] Webhook of board ${link.trelloBoardId} could not be deleted: ${sync.shortError(err)}`);
    }
  }
  return linkView({ ...link, client: null });
}

/**
 * Say which CRM user a Trello member is (null = nobody). The new user is credited with that member's past Trello
 * completions. Nobody is ever taken out of past completions.
 */
async function setMember(trelloMemberId, userId) {
  const member = await TrelloMemberLink.findOne({ trelloMemberId }).lean();
  if (!member) throw new AppError('Trello member not found', 404);
  let user = null;
  if (userId) {
    user = await User.findOne({ _id: userId, isActive: true, isServiceAccount: { $ne: true } }).select('firstName lastName').lean();
    if (!user) throw new AppError('Choose an active CRM user.', 400);
  }
  try {
    await TrelloMemberLink.updateOne({ _id: member._id }, { $set: { user: user ? user._id : null } });
  } catch (err) {
    if (err.code === 11000) throw new AppError('That person is already matched to another Trello member.', 409);
    throw err;
  }

  // Open cards follow the current mapping
  const previous = member.user && String(member.user) !== String(userId) ? member.user : null;
  if (previous) await TrelloCard.updateMany({ memberIds: trelloMemberId }, { $pull: { assignees: previous } });
  let credited = 0;
  if (user) {
    await TrelloCard.updateMany({ memberIds: trelloMemberId }, { $addToSet: { assignees: user._id } });
    // The one multi-row write to the ledger: only Trello rows, only this member's, and it only adds
    const res = await CardCompletion.updateMany({ source: 'trello', 'trello.memberIds': trelloMemberId, assignees: { $ne: user._id } }, { $addToSet: { assignees: user._id } });
    credited = res.modifiedCount;
  }
  return { member: { trelloMemberId, username: member.trelloUsername, fullName: member.trelloFullName }, user: user ? { id: String(user._id), name: `${user.firstName} ${user.lastName}` } : null, credited };
}

module.exports = { status, lookup, createLink, updateLink, unlink, setMember };

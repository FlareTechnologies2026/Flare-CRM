// Open work on linked Trello boards, shaped like the CRM's open cards. The one definition, like openCardFilter in
// services/boards/queries.js: KPIs, the dashboard, Team and Reports all come through here.
const TrelloBoardLink = require('../../models/TrelloBoardLink');
const TrelloCard = require('../../models/TrelloCard');
const { enabled } = require('./config');

// The first 8 characters of a Trello id are its creation time in seconds, in hex
const trelloCreatedAt = (trelloId) => new Date(parseInt(String(trelloId).slice(0, 8), 16) * 1000);

/** `extra` is merged into the filter. With the sync off nothing is returned: the mirror would be out of date. */
async function openTrelloCards(extra = {}) {
  if (!enabled()) return [];
  const links = await TrelloBoardLink.find({ active: true }).select('trelloBoardId name').lean();
  if (!links.length) return [];
  const byId = new Map(links.map((l) => [String(l._id), l]));
  const cards = await TrelloCard.find({ ...extra, link: { $in: links.map((l) => l._id) }, done: false, closed: false, listClosed: false })
    .select('trelloCardId link name url due assignees').lean();
  return cards.map((c) => {
    const link = byId.get(String(c.link));
    return {
      _id: c._id, title: c.name, assignees: c.assignees || [], deadline: c.due, url: c.url, source: 'trello',
      board: null, trelloBoardId: link.trelloBoardId, boardName: link.name, createdAt: trelloCreatedAt(c.trelloCardId)
    };
  });
}

module.exports = { openTrelloCards, trelloCreatedAt };

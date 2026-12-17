// A pretend Trello for the sync tests (not a test file itself): replaces every function of services/trello/client.js, so
// no test can reach the network.
const client = require('../services/trello/client');

const KEYS = { TRELLO_SYNC_ENABLED: 'true', TRELLO_API_KEY: 'test-key', TRELLO_API_TOKEN: 't'.repeat(40), TRELLO_API_SECRET: 's'.repeat(40), TRELLO_WEBHOOK_URL: 'https://crm.example.com/api/webhooks/trello' };

let seq = 0;
// A Trello id: creation time in hex, then a counter
const tid = (createdAt = '2026-10-01T00:00:00Z') => Math.floor(new Date(createdAt).getTime() / 1000).toString(16).padStart(8, '0') + (++seq).toString(16).padStart(16, '0');

const notFound = () => new client.TrelloError('Not found in Trello', 404);

function fakeTrello() {
  const t = { boards: new Map(), cards: new Map(), actions: new Map(), hooks: new Map(), failWebhooks: false, failCards: new Set() };

  t.addBoard = ({ name = 'Ops', members = [] } = {}) => {
    const id = tid();
    const lists = ['Backlog', 'In progress', 'Done'].map((n) => ({ id: tid(), name: n, closed: false }));
    const board = { id, name, url: `https://trello.com/b/${id.slice(-8)}/x`, closed: false, lists, members, backlog: lists[0].id, progress: lists[1].id, done: lists[2].id };
    t.boards.set(id, board);
    return board;
  };
  t.addMember = (username) => ({ id: tid(), username, fullName: username.toUpperCase() });
  t.addCard = (board, over = {}) => {
    const id = over.id || tid(over.createdAt);
    const card = { id, name: 'Card', url: `https://trello.com/c/${id.slice(-8)}`, due: null, dueComplete: false, idList: board.backlog, idBoard: board.id, idMembers: [], closed: false, dateLastActivity: '2026-10-05T00:00:00.000Z', ...over };
    delete card.createdAt;
    t.cards.set(id, card);
    t.actions.set(id, []);
    return card;
  };

  const event = (card, type, date, data = {}, boardId = card.idBoard) => {
    const action = { type, date, data: { card: { id: card.id }, ...data } };
    if (t.actions.has(card.id)) t.actions.get(card.id).push(action);
    card.dateLastActivity = date;
    return { model: { id: boardId }, action };
  };
  // Each of these changes the card and returns the webhook payload Trello would send
  t.move = (card, idList, date) => {
    const before = card.idList;
    card.idList = idList;
    return event(card, 'updateCard', date, { listBefore: { id: before }, listAfter: { id: idList } });
  };
  t.tick = (card, dueComplete, date) => {
    const old = { dueComplete: card.dueComplete };
    card.dueComplete = dueComplete;
    return event(card, 'updateCard', date, { old, card: { id: card.id, dueComplete } });
  };
  t.touch = (card, type, date) => event(card, type, date);
  t.remove = (card, date) => { t.cards.delete(card.id); return event(card, 'deleteCard', date); };

  const originals = { ...client };
  Object.assign(client, {
    async getBoard(id) {
      const b = t.boards.get(id) || [...t.boards.values()].find((x) => x.id.slice(-8) === id);
      if (!b) throw notFound();
      return structuredClone(b);
    },
    async getBoardCards(id) {
      if (!t.boards.has(id)) throw notFound();
      return structuredClone([...t.cards.values()].filter((c) => c.idBoard === id));
    },
    async getCard(id) {
      if (t.failCards.has(id)) throw new client.TrelloError("Couldn't reach Trello");
      if (!t.cards.has(id)) throw notFound();
      return structuredClone(t.cards.get(id));
    },
    async getCardActions(id) { return structuredClone(t.actions.get(id) || []); },
    async getWebhook(id) { if (!t.hooks.has(id)) throw notFound(); return { ...t.hooks.get(id) }; },
    async listWebhooks() { return [...t.hooks.values()].map((h) => ({ ...h })); },
    async createWebhook({ boardId, callbackURL }) {
      if (t.failWebhooks) throw new client.TrelloError('Trello answered with an error (400)', 400);
      const hook = { id: tid(), idModel: boardId, callbackURL, active: true };
      t.hooks.set(hook.id, hook);
      return { ...hook };
    },
    async enableWebhook(id) { t.hooks.get(id).active = true; return { ...t.hooks.get(id) }; },
    async deleteWebhook(id) { if (!t.hooks.delete(id)) throw notFound(); return {}; }
  });
  t.restore = () => Object.assign(client, originals);
  return t;
}

module.exports = { fakeTrello, KEYS, tid };

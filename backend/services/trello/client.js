// The only place that talks to Trello's API. Trello takes the key and token in the query string, so a request URL is
// never logged and never put in an error message.
const BASE = 'https://api.trello.com/1';
const TIMEOUT_MS = 15000;
const RETRY_DELAYS_MS = [2000, 5000, 10000]; // Trello's rate limit works in 10-second windows
const PAGE_SIZE = 1000; // Trello's maximum per request

const CARD_FIELDS = 'name,url,due,dueComplete,idList,idBoard,idMembers,closed,dateLastActivity';
// Actions that can put a card in a list or tick its due date
const HISTORY_ACTIONS = 'createCard,copyCard,convertToCardFromCheckItem,emailCard,moveCardToBoard,updateCard';

class TrelloError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'TrelloError';
    this.status = status;
  }
}

const messageFor = (status) => {
  if (status === 401) return 'Trello refused the API key or token';
  if (status === 403) return "The Trello token can't access this";
  if (status === 404) return 'Not found in Trello';
  if (status === 429) return 'Trello is rate limiting requests';
  return `Trello answered with an error (${status})`;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(method, path, params = {}) {
  const query = new URLSearchParams({ ...params, key: process.env.TRELLO_API_KEY || '', token: process.env.TRELLO_API_TOKEN || '' });
  for (let attempt = 0; ; attempt += 1) {
    let res;
    let body = null;
    try {
      res = await fetch(`${BASE}${path}?${query}`, { method, headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) body = await res.json();
    } catch (err) {
      throw new TrelloError(err && err.name === 'TimeoutError' ? 'Trello did not answer in time' : "Couldn't reach Trello");
    }
    if (res.ok) return body;
    if (res.status !== 429 || attempt >= RETRY_DELAYS_MS.length) throw new TrelloError(messageFor(res.status), res.status);
    await sleep(RETRY_DELAYS_MS[attempt]);
  }
}

const id = (value) => encodeURIComponent(String(value));

// Board with its lists (archived ones too) and members. Accepts the full id or the short one from a board URL.
const getBoard = (boardId) => request('GET', `/boards/${id(boardId)}`, {
  fields: 'name,url,closed', lists: 'all', list_fields: 'name,closed', members: 'all', member_fields: 'fullName,username'
});

// Every card on the board, archived ones included
async function getBoardCards(boardId) {
  const cards = new Map();
  let before = null;
  for (;;) {
    const page = await request('GET', `/boards/${id(boardId)}/cards/all`, { fields: CARD_FIELDS, limit: String(PAGE_SIZE), ...(before ? { before } : {}) });
    const known = cards.size;
    for (const c of page) cards.set(c.id, c);
    if (page.length < PAGE_SIZE || cards.size === known) return [...cards.values()];
    before = page.reduce((min, c) => (c.id < min ? c.id : min), page[0].id); // ids start with the creation time
  }
}

const getCard = (cardId) => request('GET', `/cards/${id(cardId)}`, { fields: CARD_FIELDS });
const getCardActions = (cardId) => request('GET', `/cards/${id(cardId)}/actions`, {
  filter: HISTORY_ACTIONS, limit: String(PAGE_SIZE), fields: 'type,date,data', member: 'false', memberCreator: 'false'
});

const getWebhook = (webhookId) => request('GET', `/webhooks/${id(webhookId)}`);
const listWebhooks = () => request('GET', `/tokens/${id(process.env.TRELLO_API_TOKEN || '')}/webhooks`);
const createWebhook = ({ boardId, callbackURL }) => request('POST', '/webhooks', { idModel: boardId, callbackURL, description: 'Flare CRM' });
const enableWebhook = (webhookId) => request('PUT', `/webhooks/${id(webhookId)}`, { active: 'true' });
const deleteWebhook = (webhookId) => request('DELETE', `/webhooks/${id(webhookId)}`);

module.exports = {
  TrelloError, getBoard, getBoardCards, getCard, getCardActions, getWebhook, listWebhooks, createWebhook, enableWebhook, deleteWebhook
};

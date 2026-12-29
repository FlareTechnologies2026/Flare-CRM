// Trello sync (services/trello): the webhook's gate, what counts as a completion, the reconcile, linking boards, matching
// members, and where Trello work shows up (KPIs, client KPIs, client report, dashboard, Team, Reports).
// In-memory MongoDB and a pretend Trello (trelloFixtures.js). Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { fakeTrello, KEYS } = require('./trelloFixtures');
const { validateEnv } = require('../config/env');
const periods = require('../services/kpi/periods');
const { CATALOGUE } = require('../services/kpi/metrics');
const clientKpis = require('../services/clientKpis');
const work = require('../services/analytics/work');
const content = require('../services/monthlyReports/content');
const sync = require('../services/trello/sync');
const links = require('../services/trello/links');
const scheduler = require('../services/trello/scheduler');
const realClient = { ...require('../services/trello/client') };
const Client = require('../models/Client');
const ClientKpi = require('../models/ClientKpi');
const ClientKpiResult = require('../models/ClientKpiResult');
const TrelloBoardLink = require('../models/TrelloBoardLink');
const TrelloMemberLink = require('../models/TrelloMemberLink');
const TrelloCard = require('../models/TrelloCard');

const { mongoose, oid, mkUser, mkBoard, mkCard, mkCompletion, clearAll, models, OCT } = fx;
const { CardCompletion, AuditLog } = models;
const CRON_SECRET = 'cron-secret-for-tests';

let mongod;
let t;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([CardCompletion.init(), TrelloBoardLink.init(), TrelloMemberLink.init(), TrelloCard.init(), ClientKpiResult.init()]);
  Object.assign(process.env, KEYS, { CRON_SECRET });
  t = fakeTrello();
  const app = express();
  app.use('/api/webhooks', require('../routes/webhooks')); // before the JSON parser, as in server.js
  app.use(express.json());
  app.use('/api/integrations', require('../routes/integrations'));
  app.use('/api/cron', require('../routes/cron'));
  app.use('/api/dashboard', require('../routes/dashboard'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => {
  t.restore();
  srv.close();
  for (const k of [...Object.keys(KEYS), 'CRON_SECRET']) delete process.env[k];
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await clearAll();
  await Promise.all([Client, ClientKpi, ClientKpiResult, TrelloBoardLink, TrelloMemberLink, TrelloCard].map((m) => m.deleteMany({})));
  for (const m of [t.boards, t.cards, t.actions, t.hooks, t.failCards]) m.clear();
  t.failWebhooks = false;
  process.env.TRELLO_SYNC_ENABLED = 'true';
});

const at = (day, time = '06:00:00') => `2026-10-${String(day).padStart(2, '0')}T${time}.000Z`;
const rows = () => CardCompletion.find({ source: 'trello' }).lean();
const rowOf = (card) => CardCompletion.findOne({ 'trello.cardId': card.id }).lean();
const api = async (method, path, user, body) => {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
};

// A linked board with one mapped member (una) and one who is not mapped (guest). Tracked since 1 Oct.
async function world({ client = null, cardsBefore = () => {} } = {}) {
  const una = await mkUser('una@x.com');
  const m = { una: t.addMember('una'), guest: t.addMember('guest') };
  const board = t.addBoard({ members: [m.una, m.guest] });
  cardsBefore(board, m);
  const view = await links.createLink({ trelloBoardId: board.id, doneListId: board.done, client: client && String(client._id) }, oid());
  await TrelloBoardLink.updateOne({ _id: view.id }, { $set: { trackedSince: new Date('2026-10-01T00:00:00Z') } });
  await links.setMember(m.una.id, String(una._id));
  return { una, m, board, linkId: view.id };
}
const makeClient = (name) => Client.create({ companyName: name, contacts: [{ firstName: 'C', lastName: 'C', email: 'c@c.test', isPrimary: true }] });

// ---------- webhook gate ----------

const sign = (body, url = KEYS.TRELLO_WEBHOOK_URL) => crypto.createHmac('sha1', KEYS.TRELLO_API_SECRET).update(body + url).digest('base64');
const post = (body, signature) => fetch(`${base}/webhooks/trello`, { method: 'POST', headers: { 'content-type': 'application/json', ...(signature ? { 'x-trello-webhook': signature } : {}) }, body });
const eventually = async (check) => {
  for (let i = 0; i < 100; i += 1) { if (await check()) return; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail('did not happen in time');
};

test('webhook: only a correctly signed body is accepted, and a signed event is processed', async () => {
  const { board } = await world();
  const card = t.addCard(board);
  const body = JSON.stringify(t.move(card, board.done, at(6)));

  assert.equal((await fetch(`${base}/webhooks/trello`, { method: 'HEAD' })).status, 200);
  assert.equal((await post(body)).status, 401, 'no signature');
  assert.equal((await post(body, 'bm9wZQ==')).status, 401, 'wrong signature');
  assert.equal((await post(body, sign(body, 'https://evil.example.com/api/webhooks/trello'))).status, 401, 'signed for another address');
  assert.equal((await post(`${body} `, sign(body))).status, 401, 'changed body');
  assert.equal((await post('')).status, 401, 'empty body');
  assert.equal((await rows()).length, 0);

  assert.equal((await post('', sign(''))).status, 200, 'signed but empty: accepted and ignored');
  assert.equal((await post(body, sign(body))).status, 200);
  await eventually(async () => (await rows()).length === 1);
});

test('feature off: webhook 404, cron 503, settings say so and refuse changes', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const cron = () => fetch(`${base}/cron/trello-sync`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
  process.env.TRELLO_SYNC_ENABLED = 'false';
  assert.equal((await post('{}', sign('{}'))).status, 404);
  assert.equal((await fetch(`${base}/webhooks/trello`, { method: 'HEAD' })).status, 404);
  assert.equal((await cron()).status, 503);
  assert.equal((await api('GET', '/integrations/trello', boss)).body.data.enabled, false);
  assert.equal((await api('POST', '/integrations/trello/sync', boss, {})).status, 503);
  process.env.TRELLO_SYNC_ENABLED = 'true';
  assert.equal((await cron()).status, 200);
  assert.equal((await fetch(`${base}/cron/trello-sync`)).status, 401);
});

test('startup checks: all four settings are required in production once the sync is on', () => {
  const good = { NODE_ENV: 'production', MONGODB_URI: 'mongodb://x/y', JWT_SECRET: 'a'.repeat(40), FRONTEND_URL: 'https://crm.example.com' };
  assert.deepEqual(validateEnv({ ...good, TRELLO_SYNC_ENABLED: 'false' }), []);
  assert.deepEqual(validateEnv({ ...good, ...KEYS }), []);
  assert.equal(validateEnv({ ...good, TRELLO_SYNC_ENABLED: 'true' }).length, 4);
  const weak = validateEnv({ ...good, ...KEYS, TRELLO_API_SECRET: 'zq9-weak' });
  assert.equal(weak.length, 1);
  assert.doesNotMatch(weak.join(), /zq9/);
});

// ---------- completions ----------

test('moving into Done records one completion with Trello\'s time; repeats and a reconcile add nothing', async () => {
  const { una, m, board } = await world();
  const card = t.addCard(board, { name: 'Ship it', idMembers: [m.una.id, m.guest.id], due: at(6) });
  const event = t.move(card, board.done, at(6, '05:00:00'));
  assert.equal((await sync.handleEvent(event)).outcome, 'recorded');
  await sync.handleEvent(event);
  await Promise.all([sync.handleEvent(event), sync.handleEvent(event)]);
  await sync.reconcile();

  const all = await rows();
  assert.equal(all.length, 1);
  const [r] = all;
  assert.equal(r.title, 'Ship it');
  assert.equal(r.doneAt.toISOString(), at(6, '05:00:00'));
  assert.equal(r.onTime, true);
  assert.equal(r.board, null);
  assert.deepEqual(r.assignees.map(String), [String(una._id)]);
  assert.deepEqual(r.trello.memberIds, [m.una.id, m.guest.id]);
  assert.equal(r.trello.backfilled, false);
  assert.notEqual(String(r.card), card.id, 'a Trello id is never used as a card id');
});

test('ticking the due date records a completion; a later move into Done adds nothing. Late and no due date', async () => {
  const { board } = await world();
  const late = t.addCard(board, { due: at(5) });
  await sync.handleEvent(t.tick(late, true, at(7)));
  assert.equal((await rowOf(late)).onTime, false);
  await sync.handleEvent(t.move(late, board.done, at(9)));
  assert.equal((await rowOf(late)).doneAt.toISOString(), at(7));

  const noDue = t.addCard(board);
  await sync.handleEvent(t.move(noDue, board.done, at(8)));
  assert.equal((await rowOf(noDue)).onTime, null);
  assert.equal((await rows()).length, 2);
});

test('a card that stops being done loses its completion, like a reopened CRM card, and can earn a new one', async () => {
  const { board } = await world();
  const card = t.addCard(board);
  await sync.handleEvent(t.move(card, board.done, at(6)));
  await sync.handleEvent(t.tick(card, true, at(6, '07:00:00')));
  await sync.handleEvent(t.move(card, board.progress, at(7)));
  assert.equal((await rows()).length, 1, 'still ticked, so still done');
  assert.equal((await sync.handleEvent(t.tick(card, false, at(8)))).outcome, 'reopened');
  assert.equal((await rows()).length, 0);
  await sync.handleEvent(t.move(card, board.done, at(9)));
  assert.equal((await rowOf(card)).doneAt.toISOString(), at(9));
});

test('reopening a Trello card never touches CRM completions', async () => {
  const { una, board } = await world();
  await mkCompletion([una], new Date(at(5)));
  const card = t.addCard(board);
  await sync.handleEvent(t.move(card, board.done, at(6)));
  await sync.handleEvent(t.move(card, board.backlog, at(7)));
  assert.equal(await CardCompletion.countDocuments({}), 1);
});

test('deleting, archiving or moving a finished card to an untracked board keeps its completion', async () => {
  const { board } = await world();
  const elsewhere = t.addBoard({ name: 'Untracked' });
  const [deleted, archived, moved] = [0, 0, 0].map(() => t.addCard(board));
  for (const c of [deleted, archived, moved]) await sync.handleEvent(t.move(c, board.done, at(6)));
  await sync.handleEvent(t.remove(deleted, at(7)));
  archived.closed = true;
  await sync.handleEvent(t.touch(archived, 'updateCard', at(7)));
  moved.idBoard = elsewhere.id;
  moved.idList = elsewhere.backlog;
  const e = t.touch(moved, 'moveCardFromBoard', at(7));
  await sync.handleEvent({ ...e, model: { id: board.id } });
  await sync.reconcile();
  assert.equal((await rows()).length, 3);
  assert.equal(await TrelloCard.countDocuments({}), 1, 'the mirror keeps only cards still on the board');
});

test('events from boards without an active link, and malformed events, are ignored', async () => {
  const { board, linkId } = await world();
  const other = t.addBoard();
  assert.equal((await sync.handleEvent(t.move(t.addCard(other), other.done, at(6)))).status, 'ignored');
  for (const bad of [null, {}, { model: { id: { $ne: null } }, action: {} }, { model: { id: board.id }, action: { type: 'updateCard', date: at(6), data: { card: { id: '../boards' } } } }]) {
    assert.equal((await sync.handleEvent(bad)).status, 'ignored');
  }
  await links.unlink(linkId, oid());
  assert.equal((await sync.handleEvent(t.move(t.addCard(board), board.done, at(6)))).status, 'ignored');
  assert.equal((await rows()).length, 0);
});

// ---------- reconcile ----------

test('reconcile fills what was missed, with the real time when Trello knows it, and a second run changes nothing', async () => {
  const { board } = await world();
  const known = t.addCard(board);
  t.move(known, board.done, at(6)); // the event never arrives
  known.dateLastActivity = at(20);  // commented on later
  const unknown = t.addCard(board, { idList: board.done, dateLastActivity: at(9) });
  const reopened = t.addCard(board);
  await sync.handleEvent(t.move(reopened, board.done, at(6)));
  t.move(reopened, board.backlog, at(7)); // missed too

  const first = await sync.reconcile();
  assert.deepEqual([first.recorded, first.reopened, first.boardsWithProblems], [2, 1, 0]);
  assert.equal((await rowOf(known)).doneAt.toISOString(), at(6));
  assert.equal((await rowOf(known)).trello.backfilled, false);
  assert.equal((await rowOf(unknown)).doneAt.toISOString(), at(9));
  assert.equal((await rowOf(unknown)).trello.backfilled, true);

  const snapshot = async () => JSON.stringify([await rows(), await TrelloCard.find().select('-syncedAt -updatedAt').lean()]);
  const was = await snapshot();
  const second = await sync.reconcile();
  assert.deepEqual([second.recorded, second.reopened], [0, 0]);
  assert.equal(await snapshot(), was);
});

test('a failed event is shown on the board and repaired by the next reconcile', async () => {
  const { board } = await world();
  const card = t.addCard(board);
  t.failCards.add(card.id);
  assert.equal((await sync.handleEvent(t.move(card, board.done, at(6)))).status, 'failed');
  assert.match((await TrelloBoardLink.findOne().lean()).lastSyncError, /reach Trello/);
  await sync.reconcile();
  assert.equal((await rows()).length, 1);
  assert.equal((await TrelloBoardLink.findOne().lean()).lastSyncError, null);
});

test('reconcile brings back a lost or disabled webhook, and one broken board does not stop the others', async () => {
  const { board, linkId } = await world();
  t.hooks.clear();
  await sync.reconcile();
  assert.equal(t.hooks.size, 1);
  [...t.hooks.values()][0].active = false;
  await sync.reconcile();
  assert.equal([...t.hooks.values()][0].active, true);
  assert.equal(t.hooks.size, 1);

  const second = t.addBoard({ name: 'Second' });
  await links.createLink({ trelloBoardId: second.id, doneListId: second.done }, oid());
  await TrelloBoardLink.updateMany({}, { $set: { trackedSince: new Date('2026-10-01T00:00:00Z') } });
  t.boards.delete(board.id);
  t.move(t.addCard(second), second.done, at(6));
  const r = await sync.reconcile();
  assert.deepEqual([r.boards, r.boardsWithProblems, r.recorded], [2, 1, 1]);
  assert.ok((await TrelloBoardLink.findById(linkId).lean()).lastSyncError);
  const cron = await fetch(`${base}/cron/trello-sync`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
  assert.equal(cron.status, 500);
});

// ---------- nightly schedule ----------

test('scheduler: production only and only while the sync is on; importing it starts nothing', () => {
  assert.equal(scheduler.enabled({ NODE_ENV: 'production', TRELLO_SYNC_ENABLED: 'true' }), true);
  assert.equal(scheduler.enabled({ NODE_ENV: 'production', TRELLO_SYNC_ENABLED: 'false' }), false);
  assert.equal(scheduler.enabled({ NODE_ENV: 'production' }), false);
  assert.equal(scheduler.enabled({ NODE_ENV: 'development', TRELLO_SYNC_ENABLED: 'true' }), false);
  assert.equal(scheduler.start(), false); // NODE_ENV is not production here
});

test('scheduler: the slot is the most recent 23:45 IST', () => {
  const slot = (iso) => scheduler.lastSlot(new Date(iso)).toISOString();
  assert.equal(slot('2026-10-06T18:14:59.999Z'), '2026-10-05T18:15:00.000Z', '23:44:59 IST: still last night');
  assert.equal(slot('2026-10-06T18:15:00.000Z'), '2026-10-06T18:15:00.000Z', '23:45 IST');
  assert.equal(slot('2026-10-06T18:45:00.000Z'), '2026-10-06T18:15:00.000Z', '00:15 IST the next day');
});

// Ticks at a fixed time in October. `ran` says whether the boards were really synced: a sync stamps lastSyncAt.
function clock(t0) {
  scheduler.stop(); // forget earlier ticks
  const setSynced = (iso) => TrelloBoardLink.updateMany({}, { $set: { lastSyncAt: iso && new Date(iso) } });
  const ran = async (minutes) => {
    const before = await TrelloBoardLink.findOne().lean();
    await new Promise((r) => setTimeout(r, 2));
    await scheduler.tick(new Date(new Date(t0).getTime() + minutes * 60000));
    return Number((await TrelloBoardLink.findOne().lean()).lastSyncAt) !== Number(before.lastSyncAt);
  };
  return { setSynced, ran };
}

test('scheduler: syncs once per night, and makes up a night the server missed', async () => {
  const { board } = await world();
  t.move(t.addCard(board), board.done, at(6)); // the event never arrives
  const { setSynced, ran } = clock('2026-10-06T18:15:00Z');

  await setSynced('2026-10-06T10:00:00Z');
  assert.equal(await ran(-1), false, '23:44 IST: last night is done, tonight is not due');
  assert.equal((await rows()).length, 0);
  assert.equal(await ran(0), true, '23:45 IST');
  assert.equal((await rows()).length, 1);
  assert.equal(await ran(1), false);
  assert.equal(await ran(600), false);

  scheduler.stop(); // a restart the next morning
  await setSynced('2026-10-06T18:16:00Z');
  assert.equal(await ran(600), false, 'last night was done before the restart');
  scheduler.stop();
  await setSynced('2026-10-06T10:00:00Z');
  assert.equal(await ran(600), true, 'last night was missed');
});

test('scheduler: a board with a problem is tried 3 times, 10 minutes apart, then left until the next night', async () => {
  const { board } = await world();
  const { setSynced, ran } = clock('2026-10-06T18:15:00Z');
  await setSynced('2026-10-06T10:00:00Z');
  const saved = t.boards.get(board.id);
  t.boards.delete(board.id);
  assert.equal(await ran(0), true);
  assert.equal(await ran(9), false, 'too soon');
  assert.equal(await ran(10), true);
  assert.equal(await ran(20), true);
  assert.equal(await ran(30), false, 'gave up for tonight');
  assert.ok((await TrelloBoardLink.findOne().lean()).lastSyncError, 'shown in Settings');

  t.boards.set(board.id, saved);
  await setSynced('2026-10-06T18:35:00Z');
  assert.equal(await ran(24 * 60), true, 'the next night');
  assert.equal((await TrelloBoardLink.findOne().lean()).lastSyncError, null);
  assert.equal(await ran(24 * 60 + 10), false, 'no retry after a good run');
});

// ---------- linking ----------

test('cards already done when a board is linked are not counted, but count if finished again', async () => {
  let old;
  const { board } = await world({ cardsBefore: (b) => { old = t.addCard(b, { idList: b.done }); t.addCard(b, { dueComplete: true, due: at(1) }); } });
  await sync.handleEvent(t.touch(old, 'addMemberToCard', at(5)));
  await sync.reconcile();
  assert.equal((await rows()).length, 0);
  await sync.handleEvent(t.move(old, board.progress, at(6)));
  await sync.handleEvent(t.move(old, board.done, at(7)));
  assert.equal((await rows()).length, 1);
});

test('changing the Done list neither reopens finished cards nor counts what is already in the new list', async () => {
  const { board, linkId } = await world();
  const finished = t.addCard(board);
  await sync.handleEvent(t.move(finished, board.done, at(6)));
  t.addCard(board, { idList: board.progress });
  await links.updateLink(linkId, { doneListId: board.progress }, oid());
  await sync.reconcile();
  assert.equal((await rows()).length, 1);
  const next = t.addCard(board);
  await sync.handleEvent(t.move(next, board.progress, at(8)));
  assert.equal((await rows()).length, 2);
});

test('a board still links when the webhook cannot be created; relinking reuses the row', async () => {
  t.failWebhooks = true;
  const { board, linkId } = await world();
  const link = await TrelloBoardLink.findById(linkId).lean();
  assert.deepEqual([link.active, link.webhookActive], [true, false]);
  assert.match(link.lastSyncError, /Webhook/);
  t.failWebhooks = false;
  await assert.rejects(links.createLink({ trelloBoardId: board.id, doneListId: board.done }, oid()), /already linked/);
  await links.unlink(linkId, oid());
  const again = await links.createLink({ trelloBoardId: board.id, doneListId: board.done }, oid());
  assert.equal(again.id, linkId);
  assert.equal(t.hooks.size, 1);
  await links.unlink(linkId, oid());
  assert.equal(t.hooks.size, 0);
});

// ---------- members ----------

test('matching a member credits their past Trello rows only, and removing the match takes nothing back', async () => {
  const { una, m, board } = await world();
  const gus = await mkUser('gus@x.com');
  const crm = await mkCompletion([una], new Date(at(5)));
  const [theirs, notTheirs] = [t.addCard(board, { idMembers: [m.guest.id] }), t.addCard(board, { idMembers: [m.una.id] })];
  const open = t.addCard(board, { idMembers: [m.guest.id], due: at(8) });
  for (const c of [theirs, notTheirs]) await sync.handleEvent(t.move(c, board.done, at(6)));
  await sync.handleEvent(t.touch(open, 'createCard', at(6)));
  assert.deepEqual((await rowOf(theirs)).assignees, []);
  assert.equal((await links.status()).unmappedCompletions, 1);

  const r = await links.setMember(m.guest.id, String(gus._id));
  assert.equal(r.credited, 1);
  assert.deepEqual((await rowOf(theirs)).assignees.map(String), [String(gus._id)]);
  assert.deepEqual((await rowOf(notTheirs)).assignees.map(String), [String(una._id)]);
  assert.deepEqual((await CardCompletion.findById(crm._id).lean()).assignees.map(String), [String(una._id)]);
  assert.deepEqual((await TrelloCard.findOne({ trelloCardId: open.id }).lean()).assignees.map(String), [String(gus._id)]);
  assert.equal((await links.status()).unmappedCompletions, 0);

  await assert.rejects(links.setMember(m.una.id, String(gus._id)), /already matched/);
  await links.setMember(m.guest.id, null);
  assert.deepEqual((await rowOf(theirs)).assignees.map(String), [String(gus._id)]);
  assert.deepEqual((await TrelloCard.findOne({ trelloCardId: open.id }).lean()).assignees, []);
});

test('only active people can be matched', async () => {
  const { m } = await world();
  const gone = await mkUser('gone@x.com', { isActive: false });
  const bot = await mkUser('bot@x.com', { isServiceAccount: true });
  for (const u of [gone, bot]) await assert.rejects(links.setMember(m.guest.id, String(u._id)), /active CRM user/);
});

// ---------- settings API ----------

test('settings routes: superadmin only, validated, audited', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const admin = await mkUser('admin@x.com', { role: 'admin', permissions: ['settings.manage', 'settings.view'] });
  const acme = await makeClient('Acme');
  const member = t.addMember('una');
  const board = t.addBoard({ members: [member] });
  const id = String(oid());
  const routes = [
    ['GET', ''], ['POST', '/boards/lookup', { url: board.url }], ['POST', '/boards', { trelloBoardId: board.id, doneListId: board.done }],
    ['PATCH', `/boards/${id}`, { client: null }], ['DELETE', `/boards/${id}`], ['PUT', `/members/${member.id}`, { user: null }], ['POST', '/sync', {}]
  ];
  for (const [method, path, body] of routes) {
    assert.equal((await api(method, `/integrations/trello${path}`, admin, body)).status, 403, `${method} ${path}`);
    assert.equal((await api(method, `/integrations/trello${path}`, null, body)).status, 401, `${method} ${path}`);
  }

  const call = (method, path, body) => api(method, `/integrations/trello${path}`, boss, body);
  assert.equal((await call('POST', '/boards/lookup', { url: 'https://evil.example.com/b/abcd1234' })).status, 400);
  assert.equal((await call('POST', '/boards/lookup', { url: 'https://trello.com/b/zzzzzzzz/x' })).status, 404);
  const found = (await call('POST', '/boards/lookup', { url: board.url })).body.data;
  assert.deepEqual([found.trelloBoardId, found.lists.length, found.alreadyLinked], [board.id, 3, false]);
  assert.equal((await call('POST', '/boards', { trelloBoardId: board.id, doneListId: String(oid()) })).status, 400);
  assert.equal((await call('POST', '/boards', { trelloBoardId: board.id, doneListId: board.done, client: String(oid()) })).status, 400);
  const made = await call('POST', '/boards', { trelloBoardId: board.id, doneListId: board.done, client: String(acme._id), active: false });
  assert.equal(made.status, 201);
  assert.equal(made.body.data.client.name, 'Acme');
  assert.equal(made.body.data.webhookActive, true);
  assert.equal((await call('PATCH', `/boards/${made.body.data.id}`, {})).status, 400);
  assert.equal((await call('PATCH', `/boards/${made.body.data.id}`, { client: null })).body.data.client, null);
  assert.equal((await call('PUT', `/members/${member.id}`, { user: String(boss._id) })).body.data.user.id, String(boss._id));
  assert.equal((await call('POST', '/sync', {})).status, 200);
  assert.equal((await call('POST', '/sync', {})).status, 429);
  assert.equal((await call('DELETE', `/boards/${made.body.data.id}`)).status, 200);
  const status = (await call('GET', '')).body.data;
  assert.deepEqual([status.links.length, status.members.length], [0, 1]);
  assert.equal(await AuditLog.countDocuments({ entity: 'settings', 'metadata.kind': 'trello' }), 5);
  assert.doesNotMatch(JSON.stringify([status, await AuditLog.find().lean()]), new RegExp(`${KEYS.TRELLO_API_TOKEN}|${KEYS.TRELLO_API_SECRET}`));
});

test('the real API client never puts the key or token in an error', async () => {
  const realFetch = global.fetch;
  try {
    for (const reply of [async () => new Response('no', { status: 401 }), async (url) => { throw new Error(`failed: ${url}`); }]) {
      global.fetch = reply;
      await assert.rejects(realClient.getCard('abc'), (e) => e.name === 'TrelloError' && !JSON.stringify([e.message, e.stack, String(e.cause)]).includes(KEYS.TRELLO_API_TOKEN));
    }
  } finally { global.fetch = realFetch; }
});

// ---------- where it counts ----------

test('KPI metrics: Trello work is added to CRM work, and overdue leaves out what is not open', async () => {
  const { una, m, board, linkId } = await world();
  const crmBoard = await mkBoard({ name: 'CRM board' });
  await mkCompletion([una], new Date(at(5)), new Date(at(6)), { board: crmBoard._id });
  await mkCard(crmBoard, [una], { title: 'CRM late', deadline: new Date(at(10)) });
  const mine = { idMembers: [m.una.id] };
  await sync.handleEvent(t.move(t.addCard(board, { ...mine, name: 'Trello done', due: at(5) }), board.done, at(7)));
  const late = { ...mine, due: at(10) };
  t.addCard(board, { ...late, name: 'Trello late' });
  t.addCard(board, { ...late, closed: true });
  t.addCard(board, { ...late, dueComplete: true });
  t.addCard(board, { ...late, idList: board.done });
  t.addCard(board, { ...mine, due: at(30) });
  t.addCard(board, mine);
  const archivedList = { id: String(oid()), name: 'Old', closed: true };
  t.boards.get(board.id).lists.push(archivedList);
  t.addCard(board, { ...late, idList: archivedList.id });
  await TrelloBoardLink.updateOne({ _id: linkId }, { $set: { trackedSince: new Date(at(12)) } }); // the two done ones are not recorded
  await sync.reconcile();

  const ctx = { ownerIds: [una._id], ownerId: una._id, start: OCT.start, end: OCT.end, asOf: new Date(at(20)), params: {} };
  const value = async (k) => (await CATALOGUE[k].compute(ctx)).get(String(una._id)).value;
  assert.equal(await value('cards_completed'), 2);
  assert.equal(await value('cards_on_time_rate'), 50);
  assert.equal(await value('cards_overdue_open'), 2);

  const done = await CATALOGUE.cards_completed.sourceRecords(ctx);
  assert.deepEqual(done.map((r) => [r.title.startsWith('Trello'), r.board, r.source]), [[true, 'Ops', 'trello'], [false, 'CRM board', undefined]]);
  assert.match(done[0].url, /^https:\/\/trello\.com\/c\//);
  const overdue = await CATALOGUE.cards_overdue_open.sourceRecords(ctx);
  assert.deepEqual(overdue.map((r) => [r.title, r.board]), [['CRM late', 'CRM board'], ['Trello late', 'Ops']]);

  process.env.TRELLO_SYNC_ENABLED = 'false';
  assert.equal(await value('cards_overdue_open'), 1, 'an out-of-date mirror is not used');
  assert.equal(await value('cards_completed'), 2, 'history still counts');
  process.env.TRELLO_SYNC_ENABLED = 'true';
  await links.unlink(linkId, oid());
  assert.equal(await value('cards_overdue_open'), 1);
});

test('client KPIs and the client report count a Trello-only client, and past work stays with its client', async () => {
  const acme = await makeClient('Acme');
  const other = await makeClient('Other');
  const { una, board, linkId } = await world({ client: acme });
  await sync.handleEvent(t.move(t.addCard(board, { name: 'Logo', due: at(9) }), board.done, at(8)));
  await sync.handleEvent(t.move(t.addCard(board, { name: 'Site', due: at(9) }), board.done, at(10)));
  const late = t.addCard(board, { name: 'Late', due: at(15) });
  await sync.handleEvent(t.touch(late, 'createCard', at(3)));

  const now = new Date(at(20));
  const editor = await mkUser('edit@x.com', { permissions: ['clients.view', 'clients.edit'] });
  for (const c of [acme, other]) {
    for (const metricKey of ['tasks_completed', 'on_time_rate', 'overdue_open']) {
      await clientKpis.create(editor, { client: String(c._id), name: metricKey, source: 'auto', metricKey, target: 1 }, new Date(at(1)));
    }
  }
  const actuals = async (c) => {
    const { kpis } = await clientKpis.listForClient(editor, String(c._id), {}, now);
    return Object.fromEntries(kpis.map((k) => [k.metricKey, k.current.actual]));
  };
  assert.deepEqual(await actuals(acme), { tasks_completed: 2, on_time_rate: 50, overdue_open: 1 });
  assert.deepEqual(await actuals(other), { tasks_completed: 0, on_time_rate: null, overdue_open: 0 });

  // "Late" is finished in November: it was still open when October ended
  await sync.handleEvent(t.move(late, board.done, '2026-11-01T06:00:00.000Z'));
  const month = periods.getPeriod('monthly', now);
  const report = await content.clientReportData({ month, client: acme, now: new Date('2026-11-01T20:30:00Z') });
  assert.deepEqual(report.boards, ['Ops']);
  assert.deepEqual(report.delivery.tasks.map((x) => [x.title, x.board, x.onTime]), [['Logo', 'Ops', true], ['Site', 'Ops', false]]);
  assert.deepEqual([report.open.total, report.open.overdue, report.open.overdueTasks[0].board], [1, 1, 'Ops']);

  await links.updateLink(linkId, { client: String(other._id) }, una._id);
  assert.equal((await actuals(acme)).tasks_completed, 2);
  assert.equal((await actuals(other)).tasks_completed, 0);
});

test('dashboard, Team and the delivery report show Trello work', async () => {
  const { una, m, board } = await world();
  const now = new Date();
  const past = new Date(now.getTime() - 3 * 86400000).toISOString();
  const thisMonth = periods.getPeriod('monthly', now);
  const doneAt = new Date(Math.max(thisMonth.start.getTime(), now.getTime() - 3600000)).toISOString();
  await sync.handleEvent(t.move(t.addCard(board, { name: 'Finished', idMembers: [m.una.id] }), board.done, doneAt));
  for (const over of [{ name: 'Late', due: past }, { name: 'No date' }]) await sync.handleEvent(t.touch(t.addCard(board, { idMembers: [m.una.id], ...over }), 'createCard', past));

  const stats = (await api('GET', '/dashboard', una)).body.data.cards;
  assert.deepEqual([stats.openCards, stats.overdueCards, stats.completedThisMonth], [2, 1, 1]);
  const mine = (await api('GET', '/dashboard/my-work', una)).body.data.cards;
  assert.deepEqual(mine.map((c) => [c.title, c.board.name, c.source]), [['Late', 'Ops', 'trello'], ['No date', 'Ops', 'trello']]);

  assert.deepEqual((await work.workContext([una._id], now)).get(String(una._id)), { openCards: 2, overdueCards: 1, activeBoards: 1 });
  const person = await work.personWork(una._id, thisMonth, now);
  assert.deepEqual(person.overdueCards.map((c) => [c.title, c.boardId, c.boardName, c.source]), [['Late', null, 'Ops', 'trello']]);
  assert.deepEqual(person.completed.rows.map((c) => [c.title, c.board]), [['Finished', 'Ops']]);

  const report = await work.deliveryReport({ period: thisMonth, now });
  assert.deepEqual(report.byBoard.map((b) => [b.name, b.boardId, b.source, b.completed, b.overdueNow]), [['Ops', null, 'trello', 1, 1]]);
  assert.equal(report.overdueNow[0].url.startsWith('https://trello.com/c/'), true);
  const oneBoard = await work.deliveryReport({ period: thisMonth, boardId: oid(), now });
  assert.deepEqual([oneBoard.byBoard.length, oneBoard.overdueTotal], [0, 0]);
});

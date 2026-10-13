// Card lifecycle over HTTP: rules on lists, completion, reopen, recurrence, moves, archive/delete, validation, conflicts.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { startApp, makeUsers, stubEmail, settle } = require('./boardsHttp');

const { mongoose, clearAll, models } = fx;
const { Board, BoardList, Card, CardCompletion, CardComment, CardActivity } = models;

let mongod;
let app;
let mail;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  app = await startApp();
});
after(async () => { app.srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(() => { mail = stubEmail(); });
afterEach(async () => { mail.restore(); await clearAll(); });

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

// A board with the default lists, boardAdmin (admin) and member on it
async function world() {
  const u = await makeUsers();
  const board = (await app.api('POST', '/boards', u.boardAdmin, { name: 'Alpha' })).body.data;
  await app.api('POST', `/boards/${board._id}/members`, u.boardAdmin, { user: String(u.member._id) });
  const lists = await BoardList.find({ board: board._id }).sort({ position: 1 });
  const [todo, doing, done] = lists.map((l) => String(l._id));
  const add = async (listId, body, who = u.member) => (await app.api('POST', `/lists/${listId}/cards`, who, body));
  return { u, board, boardId: board._id, todo, doing, done, add };
}

test('create: a list that requires a due date refuses a card without one', async () => {
  const w = await world();
  const bad = await w.add(w.doing, { title: 'No date' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /due date is required/i);
  assert.equal((await w.add(w.doing, { title: 'Dated', deadline: tomorrow() })).status, 201);
  assert.equal((await w.add(w.todo, { title: 'Free' })).status, 201);
});

test('moving into a completion list completes the card once; retries do not duplicate the ledger; moving out does not reopen', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'Ship it', assignees: [String(w.u.member._id)], deadline: tomorrow() })).body.data;
  const move = () => app.api('POST', `/cards/${card._id}/move`, w.u.member, { listId: w.done });

  const first = await move();
  assert.equal(first.status, 200);
  assert.ok(first.body.data.card.doneAt);
  assert.equal(String(first.body.data.card.completedBy._id), String(w.u.member._id));
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 1);
  const row = await CardCompletion.findOne({ card: card._id });
  assert.equal(String(row.board), String(w.boardId));
  assert.equal(row.onTime, true);

  assert.equal((await move()).status, 200);                                             // retry
  assert.equal((await app.api('POST', `/cards/${card._id}/complete`, w.u.member)).status, 200);
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 1);

  await app.api('POST', `/cards/${card._id}/move`, w.u.member, { listId: w.todo });      // out of Done
  assert.ok((await Card.findById(card._id)).doneAt, 'moving out of a completion list does not reopen');
});

test('complete with the check circle, then reopen: who may, ledger row removed, a fresh row on re-completion', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'T', assignees: [String(w.u.member._id)] })).body.data;
  await app.api('POST', `/boards/${w.boardId}/members`, w.u.boardAdmin, { user: String(w.u.other._id) });

  assert.equal((await app.api('POST', `/cards/${card._id}/complete`, w.u.member)).status, 200);
  assert.equal((await app.api('POST', `/cards/${card._id}/reopen`, w.u.other)).status, 403);        // board member, not on the card
  assert.equal((await app.api('POST', `/cards/${card._id}/reopen`, w.u.viewer)).status, 403);
  const r = await app.api('POST', `/cards/${card._id}/reopen`, w.u.member);                        // a member of the card
  assert.equal(r.status, 200);
  assert.equal(r.body.data.doneAt, null);
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 0);

  await app.api('POST', `/cards/${card._id}/complete`, w.u.member);
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 1);
  assert.equal((await app.api('POST', `/cards/${card._id}/reopen`, w.u.boardAdmin)).status, 200);  // a board admin
  const types = (await CardActivity.find({ card: card._id })).map((a) => a.type);
  assert.ok(types.includes('card_completed') && types.includes('card_reopened'));
});

test('a completed card is locked except labels; reopen to edit', async () => {
  const w = await world();
  const label = (await app.api('POST', `/boards/${w.boardId}/labels`, w.u.boardAdmin, { name: 'Bug', color: 'red' })).body.data[0];
  const card = (await w.add(w.todo, { title: 'T' })).body.data;
  await app.api('POST', `/cards/${card._id}/complete`, w.u.member);
  const locked = await app.api('PUT', `/cards/${card._id}`, w.u.member, { title: 'New' });
  assert.equal(locked.status, 400);
  assert.match(locked.body.message, /Reopen/);
  assert.equal((await app.api('POST', `/cards/${card._id}/checklists`, w.u.member, { title: 'x' })).status, 400);
  assert.equal((await app.api('PUT', `/cards/${card._id}`, w.u.member, { labels: [label._id] })).status, 200);
});

test('recurring card: completing spawns exactly one next card in the first open list; reopen + re-complete does not spawn another', async () => {
  const w = await world();
  const card = (await w.add(w.doing, {
    title: 'Weekly report', deadline: tomorrow(), assignees: [String(w.u.member._id)], recurrence: { type: 'daily' }, description: 'Do it'
  })).body.data;
  await app.api('POST', `/cards/${card._id}/checklists`, w.u.member, { title: 'Steps' });
  const checklist = (await Card.findById(card._id)).checklists[0];
  await app.api('POST', `/cards/${card._id}/checklists/${checklist._id}/items`, w.u.member, { text: 'Step 1' });
  await app.api('PUT', `/cards/${card._id}/checklists/${checklist._id}/items/${(await Card.findById(card._id)).checklists[0].items[0]._id}`, w.u.member, { done: true });
  mail.sent.length = 0;

  await app.api('POST', `/cards/${card._id}/complete`, w.u.member);
  await settle();
  const series = await Card.find({ recurrenceSeriesId: card.recurrenceSeriesId });
  assert.equal(series.length, 2);
  const next = series.find((c) => String(c._id) !== String(card._id));
  assert.equal(String(next.list), w.todo, 'goes to the first non-completion list');
  assert.equal(next.doneAt, null);
  assert.equal(next.description, 'Do it');
  assert.equal(next.checklists[0].items[0].done, false, 'checklist items are reset');
  assert.deepEqual(next.assignees.map(String), [String(w.u.member._id)]);
  assert.ok(new Date(next.deadline) > new Date());
  assert.equal(mail.sent.length, 1, 'the new occurrence notifies its assignees');

  await app.api('POST', `/cards/${card._id}/reopen`, w.u.boardAdmin);
  await app.api('POST', `/cards/${card._id}/complete`, w.u.member);
  assert.equal(await Card.countDocuments({ recurrenceSeriesId: card.recurrenceSeriesId }), 2);
});

test('assignment emails go only to newly added members', async () => {
  const w = await world();
  await app.api('POST', `/boards/${w.boardId}/members`, w.u.boardAdmin, { user: String(w.u.other._id) });
  const card = (await w.add(w.todo, { title: 'T', assignees: [String(w.u.member._id)] })).body.data;
  await settle();
  assert.deepEqual(mail.sent.map((m) => m.to), [String(w.u.member._id)]);
  assert.equal(mail.sent[0].board, 'Alpha');
  assert.equal(mail.sent[0].list, 'To Do');

  mail.sent.length = 0;
  await app.api('PUT', `/cards/${card._id}`, w.u.member, { assignees: [String(w.u.member._id), String(w.u.other._id)] });
  await settle();
  assert.deepEqual(mail.sent.map((m) => m.to), [String(w.u.other._id)]);

  mail.sent.length = 0;
  await app.api('PUT', `/cards/${card._id}`, w.u.member, { title: 'Renamed' });
  await settle();
  assert.equal(mail.sent.length, 0);
});

test('an unassigned card is allowed, and members can be cleared', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'T', assignees: [String(w.u.member._id)] })).body.data;
  const cleared = await app.api('PUT', `/cards/${card._id}`, w.u.member, { assignees: [] });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body.data.assignees, []);
});

test('move: order within and across lists via neighbours; a due date is required for the target list', async () => {
  const w = await world();
  const a = (await w.add(w.todo, { title: 'a' })).body.data;
  const b = (await w.add(w.todo, { title: 'b' })).body.data;
  const c = (await w.add(w.todo, { title: 'c' })).body.data;
  const titles = async (list) => (await Card.find({ list, archivedAt: null }).sort({ position: 1, _id: 1 })).map((x) => x.title);

  await app.api('POST', `/cards/${c._id}/move`, w.u.member, { listId: w.todo, afterCardId: a._id });
  assert.deepEqual(await titles(w.todo), ['c', 'a', 'b']);
  await app.api('POST', `/cards/${c._id}/move`, w.u.member, { listId: w.todo, beforeCardId: b._id });
  assert.deepEqual(await titles(w.todo), ['a', 'b', 'c']);

  const noDate = await app.api('POST', `/cards/${a._id}/move`, w.u.member, { listId: w.doing });
  assert.equal(noDate.status, 400);
  assert.equal((await Card.findById(a._id)).list.toString(), w.todo, 'a refused move leaves the card where it was');
  const withDate = await app.api('POST', `/cards/${a._id}/move`, w.u.member, { listId: w.doing, deadline: tomorrow() });
  assert.equal(withDate.status, 200);
  assert.deepEqual(await titles(w.todo), ['b', 'c']);
  assert.deepEqual(await titles(w.doing), ['a']);

  // stale neighbour
  const stale = await app.api('POST', `/cards/${b._id}/move`, w.u.member, { listId: w.todo, beforeCardId: a._id });
  assert.equal(stale.status, 409);
});

test('move to another board: labels dropped, members must be on the target board', async () => {
  const w = await world();
  const other = (await app.api('POST', '/boards', w.u.boardAdmin, { name: 'Beta' })).body.data;
  const otherTodo = String((await BoardList.findOne({ board: other._id, name: 'To Do' }))._id);
  const label = (await app.api('POST', `/boards/${w.boardId}/labels`, w.u.boardAdmin, { name: 'Bug', color: 'red' })).body.data[0];
  const card = (await w.add(w.todo, { title: 'T', labels: [label._id], assignees: [String(w.u.member._id)] })).body.data;

  const refused = await app.api('POST', `/cards/${card._id}/move`, w.u.boardAdmin, { listId: otherTodo });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'ASSIGNEES_NOT_ON_BOARD');

  const moved = await app.api('POST', `/cards/${card._id}/move`, w.u.boardAdmin, { listId: otherTodo, addMissingMembers: true });
  assert.equal(moved.status, 200);
  assert.equal(String(moved.body.data.card.board), String(other._id));
  assert.deepEqual(moved.body.data.card.labels, []);
  assert.equal(moved.body.data.warnings.length, 1);
  assert.ok((await Board.findById(other._id)).members.some((m) => String(m.user) === String(w.u.member._id)));
  // a member of only the source board cannot move cards into a board they are not on
  const sneaky = await app.api('POST', `/cards/${card._id}/move`, w.u.other, { listId: w.todo });
  assert.equal(sneaky.status, 403);
});

test('archive, restore, delete only when archived; deleting keeps the ledger row; comments and activity go', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'T', assignees: [String(w.u.member._id)] })).body.data;
  await app.api('POST', `/cards/${card._id}/comments`, w.u.member, { body: 'hello' });
  await app.api('POST', `/cards/${card._id}/complete`, w.u.member);
  assert.equal((await app.api('DELETE', `/cards/${card._id}`, w.u.boardAdmin)).status, 400);

  await app.api('POST', `/cards/${card._id}/archive`, w.u.member);
  let payload = (await app.api('GET', `/boards/${w.boardId}`, w.u.member)).body.data;
  assert.equal(payload.cards.length, 0, 'archived cards are not on the board');
  const archived = (await app.api('GET', `/boards/${w.boardId}/archived?type=cards`, w.u.member)).body.data;
  assert.equal(archived.total, 1);
  assert.equal((await app.api('POST', `/cards/${card._id}/restore`, w.u.member)).status, 200);
  payload = (await app.api('GET', `/boards/${w.boardId}`, w.u.member)).body.data;
  assert.equal(payload.cards.length, 1);

  await app.api('POST', `/cards/${card._id}/archive`, w.u.member);
  assert.equal((await app.api('DELETE', `/cards/${card._id}`, w.u.boardAdmin)).status, 200);
  assert.equal(await Card.countDocuments(), 0);
  assert.equal(await CardComment.countDocuments(), 0);
  assert.equal(await CardActivity.countDocuments({ card: card._id }), 0);
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 1);
});

test('validation: title, description, links, checklist limits, due-date format', async () => {
  const w = await world();
  assert.equal((await w.add(w.todo, { title: '' })).status, 400);
  assert.equal((await w.add(w.todo, { title: 'x'.repeat(513) })).status, 400);
  assert.equal((await w.add(w.todo, { title: 'x'.repeat(512) })).status, 201);
  assert.equal((await w.add(w.todo, { title: 'T', description: 'd'.repeat(10001) })).status, 400);
  const card = (await w.add(w.todo, { title: 'T', description: 'd'.repeat(10000) })).body.data;
  assert.equal((await w.add(w.todo, { title: 'T', deadline: 'not a date' })).status, 400);

  const badLink = await app.api('POST', `/cards/${card._id}/links`, w.u.member, { url: 'javascript:alert(1)' });
  assert.equal(badLink.status, 400);
  assert.equal((await app.api('POST', `/cards/${card._id}/links`, w.u.member, { url: 'ftp://x.com/a' })).status, 400);
  const link = await app.api('POST', `/cards/${card._id}/links`, w.u.member, { url: 'https://example.com/doc', title: 'Doc' });
  assert.equal(link.status, 201);
  assert.equal(link.body.data.links.length, 1);
  const linkId = link.body.data.links[0]._id;
  assert.equal((await app.api('PUT', `/cards/${card._id}/links/${linkId}`, w.u.member, { title: 'Spec' })).body.data.links[0].title, 'Spec');
  assert.equal((await app.api('DELETE', `/cards/${card._id}/links/${linkId}`, w.u.member)).body.data.links.length, 0);

  for (let i = 0; i < 10; i += 1) assert.equal((await app.api('POST', `/cards/${card._id}/checklists`, w.u.member, { title: `c${i}` })).status, 201);
  assert.equal((await app.api('POST', `/cards/${card._id}/checklists`, w.u.member, { title: 'eleventh' })).status, 400);
  assert.equal((await app.api('POST', `/cards/${card._id}/checklists`, w.u.member, { title: '' })).status, 400);
});

test('checklists: progress on the card front, reorder, delete', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'T' })).body.data;
  await app.api('POST', `/cards/${card._id}/checklists`, w.u.member, { title: 'Steps' });
  const cl = (await Card.findById(card._id)).checklists[0]._id;
  for (const text of ['one', 'two', 'three']) await app.api('POST', `/cards/${card._id}/checklists/${cl}/items`, w.u.member, { text });
  const items = () => Card.findById(card._id).then((c) => c.checklists[0].items);
  await app.api('PUT', `/cards/${card._id}/checklists/${cl}/items/${(await items())[0]._id}`, w.u.member, { done: true });
  await app.api('PUT', `/cards/${card._id}/checklists/${cl}/items/${(await items())[2]._id}`, w.u.member, { move: 'up' });
  assert.deepEqual((await items()).map((i) => i.text), ['one', 'three', 'two']);

  const front = (await app.api('GET', `/boards/${w.boardId}`, w.u.member)).body.data.cards[0];
  assert.deepEqual(front.checklist, { done: 1, total: 3 });
  assert.equal(front.description, undefined, 'the board payload carries front fields only');

  await app.api('DELETE', `/cards/${card._id}/checklists/${cl}/items/${(await items())[0]._id}`, w.u.member);
  assert.equal((await items()).length, 2);
  assert.equal((await app.api('DELETE', `/cards/${card._id}/checklists/${cl}`, w.u.member)).body.data.checklists.length, 0);
});

test('expectedUpdatedAt: a stale edit is a 409 and changes nothing', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'T' })).body.data;
  const stale = card.updatedAt;
  await app.api('PUT', `/cards/${card._id}`, w.u.member, { title: 'First edit' });
  const r = await app.api('PUT', `/cards/${card._id}`, w.u.boardAdmin, { title: 'Second edit', expectedUpdatedAt: stale });
  assert.equal(r.status, 409);
  assert.equal((await Card.findById(card._id)).title, 'First edit');
  const fresh = (await app.api('GET', `/cards/${card._id}`, w.u.member)).body.data.card.updatedAt;
  assert.equal((await app.api('PUT', `/cards/${card._id}`, w.u.boardAdmin, { title: 'Second edit', expectedUpdatedAt: fresh })).status, 200);
});

test('labels: deleting a label removes it from cards; labels must belong to the board', async () => {
  const w = await world();
  const label = (await app.api('POST', `/boards/${w.boardId}/labels`, w.u.boardAdmin, { name: 'Bug', color: 'red' })).body.data[0];
  const card = (await w.add(w.todo, { title: 'T', labels: [label._id] })).body.data;
  assert.equal((await w.add(w.todo, { title: 'T', labels: ['aaaaaaaaaaaaaaaaaaaaaaaa'] })).status, 400);
  assert.equal((await app.api('POST', `/boards/${w.boardId}/labels`, w.u.boardAdmin, { name: 'x', color: 'chartreuse' })).status, 400);
  await app.api('DELETE', `/boards/${w.boardId}/labels/${label._id}`, w.u.boardAdmin);
  assert.deepEqual((await Card.findById(card._id)).labels, []);
});

test('the board payload and activity: created, moved and completed are recorded', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'T' })).body.data;
  await app.api('POST', `/cards/${card._id}/move`, w.u.member, { listId: w.done });
  const feed = (await app.api('GET', `/cards/${card._id}/comments`, w.u.member)).body.data;
  const types = feed.items.filter((i) => i.kind === 'activity').map((i) => i.type);
  assert.ok(['card_created', 'card_moved', 'card_completed'].every((t) => types.includes(t)));
  const boardFeed = (await app.api('GET', `/boards/${w.boardId}/activity`, w.u.member)).body.data;
  assert.ok(boardFeed.items.length >= 3);
});

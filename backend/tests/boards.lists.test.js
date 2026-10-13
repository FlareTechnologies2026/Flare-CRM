// Lists, comments, stars, board payload and routing. In-memory MongoDB. Run with: npm test
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { startApp, makeUsers, stubEmail } = require('./boardsHttp');

const { mongoose, clearAll, models } = fx;
const { BoardList, Card, CardComment, CardCompletion, CardActivity, Board, User } = models;

let mongod;
let app;
let mail;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  app = await startApp();
  mail = stubEmail();
});
after(async () => { mail.restore(); app.srv.close(); await mongoose.disconnect(); await mongod.stop(); });
afterEach(clearAll);

async function world() {
  const u = await makeUsers();
  const board = (await app.api('POST', '/boards', u.boardAdmin, { name: 'Alpha' })).body.data;
  await app.api('POST', `/boards/${board._id}/members`, u.boardAdmin, { user: String(u.member._id) });
  const lists = await BoardList.find({ board: board._id }).sort({ position: 1 });
  const [todo, doing, done] = lists.map((l) => String(l._id));
  const add = (listId, body, who = u.member) => app.api('POST', `/lists/${listId}/cards`, who, body);
  return { u, boardId: board._id, todo, doing, done, add };
}
const names = async (boardId) => (await BoardList.find({ board: boardId, archivedAt: null }).sort({ position: 1, _id: 1 })).map((l) => l.name);

test('lists: add (at the end or between), rename, flags, reorder by neighbours', async () => {
  const w = await world();
  const review = (await app.api('POST', `/boards/${w.boardId}/lists`, w.u.boardAdmin, { name: 'Review' })).body.data;
  assert.deepEqual(await names(w.boardId), ['To Do', 'In Progress', 'Done', 'Review']);
  const between = (await app.api('POST', `/boards/${w.boardId}/lists`, w.u.boardAdmin, { name: 'Blocked', beforeListId: w.doing, afterListId: w.done })).body.data;
  assert.deepEqual(await names(w.boardId), ['To Do', 'In Progress', 'Blocked', 'Done', 'Review']);

  const renamed = await app.api('PUT', `/lists/${review._id}`, w.u.boardAdmin, { name: 'QA', requireDueDate: true, completesCards: false });
  assert.equal(renamed.status, 200);
  assert.deepEqual([renamed.body.data.name, renamed.body.data.requireDueDate], ['QA', true]);

  await app.api('POST', `/lists/${between._id}/move`, w.u.boardAdmin, { beforeListId: w.todo });
  assert.deepEqual(await names(w.boardId), ['To Do', 'Blocked', 'In Progress', 'Done', 'QA']);
  assert.equal((await app.api('POST', `/boards/${w.boardId}/lists`, w.u.boardAdmin, { name: '' })).status, 400);
  assert.equal((await app.api('POST', `/boards/${w.boardId}/lists`, w.u.boardAdmin, { name: 'x'.repeat(81) })).status, 400);
});

test('archiving a list hides its cards from the board; restoring brings them back; cards cannot be added to it', async () => {
  const w = await world();
  await w.add(w.todo, { title: 'one' });
  await w.add(w.todo, { title: 'two' });
  const payload = async () => (await app.api('GET', `/boards/${w.boardId}`, w.u.member)).body.data;
  assert.equal((await payload()).cards.length, 2);

  await app.api('POST', `/lists/${w.todo}/archive`, w.u.boardAdmin);
  const hidden = await payload();
  assert.equal(hidden.cards.length, 0);
  assert.equal(hidden.lists.length, 2);
  assert.equal((await w.add(w.todo, { title: 'late' })).status, 400);
  assert.equal((await app.api('GET', `/boards/${w.boardId}/archived?type=lists`, w.u.member)).body.data.total, 1);

  await app.api('POST', `/lists/${w.todo}/restore`, w.u.boardAdmin);
  assert.equal((await payload()).cards.length, 2);
});

test('deleting an archived list deletes its cards, comments and activity but keeps their ledger rows', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'one' })).body.data;
  await app.api('POST', `/cards/${card._id}/comments`, w.u.member, { body: 'hi' });
  await app.api('POST', `/cards/${card._id}/complete`, w.u.member);
  await app.api('POST', `/lists/${w.todo}/archive`, w.u.boardAdmin);
  assert.equal((await app.api('DELETE', `/lists/${w.todo}`, w.u.boardAdmin)).status, 200);
  assert.equal(await Card.countDocuments(), 0);
  assert.equal(await CardComment.countDocuments(), 0);
  assert.equal(await CardActivity.countDocuments({ card: card._id }), 0);
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 1);
  assert.equal(await BoardList.countDocuments({ _id: w.todo }), 0);
});

test('comments: members add, only the author edits, author or board admin deletes, the count stays accurate', async () => {
  const w = await world();
  const card = (await w.add(w.todo, { title: 'T' })).body.data;
  const post = (who, body) => app.api('POST', `/cards/${card._id}/comments`, who, { body });
  const count = async () => (await Card.findById(card._id)).commentCount;

  assert.equal((await post(w.u.viewer, 'hi')).status, 403);
  assert.equal((await post(w.u.other, 'hi')).status, 403);                         // not on the board
  assert.equal((await post(w.u.member, '')).status, 400);
  assert.equal((await post(w.u.member, 'x'.repeat(5001))).status, 400);
  const c1 = (await post(w.u.member, 'first')).body.data;
  const c2 = (await post(w.u.boardAdmin, 'second')).body.data;
  assert.equal(await count(), 2);

  assert.equal((await app.api('PUT', `/cards/${card._id}/comments/${c1._id}`, w.u.boardAdmin, { body: 'edit' })).status, 403);   // admins cannot edit others
  const edited = await app.api('PUT', `/cards/${card._id}/comments/${c1._id}`, w.u.member, { body: 'edited' });
  assert.equal(edited.status, 200);
  assert.ok(edited.body.data.editedAt);

  assert.equal((await app.api('DELETE', `/cards/${card._id}/comments/${c2._id}`, w.u.member)).status, 403);                       // someone else's
  assert.equal((await app.api('DELETE', `/cards/${card._id}/comments/${c1._id}`, w.u.boardAdmin)).status, 200);                    // admin can delete any
  assert.equal((await app.api('DELETE', `/cards/${card._id}/comments/${c2._id}`, w.u.boardAdmin)).status, 200);                    // own
  assert.equal(await count(), 0);
  assert.equal((await app.api('DELETE', `/cards/${card._id}/comments/${c2._id}`, w.u.boardAdmin)).status, 404);                    // already deleted
  assert.equal(await count(), 0);
  assert.equal((await app.api('GET', `/cards/${card._id}/comments`, w.u.viewer)).status, 200);
});

test('boards home: search, client filter, scope, archived, counts and stars', async () => {
  const w = await world();
  await app.api('POST', '/boards', w.u.other, { name: 'Zeta Project' });
  await w.add(w.todo, { title: 'late', deadline: new Date(Date.now() - 86_400_000).toISOString() });
  await w.add(w.todo, { title: 'fine' });

  const all = (await app.api('GET', '/boards', w.u.member)).body.data;
  assert.deepEqual(all.map((b) => b.name), ['Alpha', 'Zeta Project']);
  const alpha = all.find((b) => b.name === 'Alpha');
  assert.deepEqual([alpha.openCards, alpha.overdueCards, alpha.myRole], [2, 1, 'member']);

  assert.deepEqual((await app.api('GET', '/boards?search=zet', w.u.member)).body.data.map((b) => b.name), ['Zeta Project']);
  assert.deepEqual((await app.api('GET', '/boards?scope=mine', w.u.member)).body.data.map((b) => b.name), ['Alpha']);
  assert.equal((await app.api('GET', '/boards?client=aaaaaaaaaaaaaaaaaaaaaaaa', w.u.member)).body.data.length, 0);

  await app.api('POST', `/boards/${w.boardId}/archive`, w.u.boardAdmin);
  assert.deepEqual((await app.api('GET', '/boards', w.u.member)).body.data.map((b) => b.name), ['Zeta Project']);
  assert.deepEqual((await app.api('GET', '/boards?archived=1', w.u.member)).body.data.map((b) => b.name), ['Alpha']);

  assert.equal((await app.api('POST', `/boards/${w.boardId}/star`, w.u.member)).status, 200);
  assert.equal((await app.api('GET', '/boards?archived=1', w.u.member)).body.data[0].starred, true);
  assert.equal((await app.api('GET', '/boards?archived=1', w.u.other)).body.data[0].starred, false);   // stars are per user
  await app.api('DELETE', `/boards/${w.boardId}/star`, w.u.member);
  assert.deepEqual((await User.findById(w.u.member._id)).starredBoards, []);
});

test('client link is optional and validated', async () => {
  const u = await makeUsers();
  assert.equal((await app.api('POST', '/boards', u.member, { name: 'No client' })).status, 201);
  const bad = await app.api('POST', '/boards', u.member, { name: 'Bad client', client: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
  assert.equal(bad.status, 400);
  assert.equal((await app.api('POST', '/boards', u.member, { name: '' })).status, 400);
  assert.equal((await app.api('POST', '/boards', u.member, { name: 'x'.repeat(121) })).status, 400);
  assert.equal((await app.api('POST', '/boards', u.member, { name: 'Duplicates are fine' })).status, 201);
  assert.equal((await app.api('POST', '/boards', u.member, { name: 'Duplicates are fine' })).status, 201);
  assert.equal(await Board.countDocuments({ name: 'Duplicates are fine' }), 2);
});

test('legacy project routes: /api/projects* answers 410 Gone; by-legacy-project finds the migrated board', async () => {
  const u = await makeUsers();
  for (const [method, url] of [['GET', '/projects'], ['GET', '/projects/abc'], ['POST', '/projects/abc/cards'], ['DELETE', '/projects/abc/cards/def']]) {
    const r = await app.api(method, url, u.boss, method === 'POST' ? {} : undefined);
    assert.equal(r.status, 410);
    assert.equal(r.body.code, 'PROJECTS_REMOVED');
    assert.match(r.body.message, /api\/boards/);
  }
  const projectId = new mongoose.Types.ObjectId();
  const board = await Board.create({ name: 'Migrated', createdBy: u.boss._id, legacyProject: projectId, members: [{ user: u.boss._id, role: 'admin' }] });
  const found = await app.api('GET', `/boards/by-legacy-project/${projectId}`, u.viewer);
  assert.equal(found.status, 200);
  assert.equal(found.body.data.boardId, String(board._id));
  assert.equal((await app.api('GET', `/boards/by-legacy-project/${new mongoose.Types.ObjectId()}`, u.viewer)).status, 404);
  assert.equal((await app.api('GET', '/boards/by-legacy-project/not-an-id', u.viewer)).status, 404);
  assert.equal((await app.api('GET', `/boards/by-legacy-project/${projectId}`)).status, 401);
});

test('unknown ids are 404 and validation errors are 400 with field messages', async () => {
  const w = await world();
  assert.equal((await app.api('GET', '/boards/aaaaaaaaaaaaaaaaaaaaaaaa', w.u.member)).status, 404);
  assert.equal((await app.api('GET', '/cards/aaaaaaaaaaaaaaaaaaaaaaaa', w.u.member)).status, 404);
  assert.equal((await app.api('PUT', '/lists/aaaaaaaaaaaaaaaaaaaaaaaa', w.u.boardAdmin, { name: 'x' })).status, 404);
  const bad = await app.api('POST', `/lists/${w.todo}/cards`, w.u.member, { description: 'no title' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.errors[0].field, 'title');
  assert.equal((await app.api('PUT', `/boards/${w.boardId}`, w.u.boardAdmin, {})).status, 400);
});

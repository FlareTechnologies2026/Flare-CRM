// Board permissions over HTTP: global boards.* keys, board roles, isAdmin override, superadmin bypass.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { startApp, makeUsers } = require('./boardsHttp');

const { mongoose, clearAll, models } = fx;
const { Board, BoardList, Card } = models;

let mongod;
let app;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  app = await startApp();
});
after(async () => { app.srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(clearAll);

// a board created by boardAdmin with `member` on it, plus one list
async function world() {
  const u = await makeUsers();
  const created = await app.api('POST', '/boards', u.boardAdmin, { name: 'Alpha' });
  assert.equal(created.status, 201);
  const boardId = created.body.data._id;
  assert.equal((await app.api('POST', `/boards/${boardId}/members`, u.boardAdmin, { user: String(u.member._id) })).status, 201);
  const list = (await BoardList.findOne({ board: boardId, name: 'To Do' }));
  return { u, boardId, listId: String(list._id) };
}

test('view: every user with boards.view sees every board; no permission, no access; anonymous is 401', async () => {
  const { u, boardId } = await world();
  assert.equal((await app.api('GET', `/boards/${boardId}`)).status, 401);
  assert.equal((await app.api('GET', `/boards/${boardId}`, u.nobody)).status, 403);
  for (const who of [u.viewer, u.other, u.member, u.boardAdmin, u.admin, u.boss]) {
    assert.equal((await app.api('GET', `/boards/${boardId}`, who)).status, 200);
  }
  const list = await app.api('GET', '/boards', u.viewer);
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].myRole, null);
});

test('create a board needs boards.create; the creator becomes a board admin', async () => {
  const u = await makeUsers();
  assert.equal((await app.api('POST', '/boards', u.viewer, { name: 'x' })).status, 403);
  const r = await app.api('POST', '/boards', u.member, { name: 'Mine' });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.myRole, 'admin');
  const lists = await BoardList.find({ board: r.body.data._id }).sort({ position: 1 });
  assert.deepEqual(lists.map((l) => [l.name, l.requireDueDate, l.completesCards]), [['To Do', false, false], ['In Progress', true, false], ['Done', false, true]]);
  const empty = await app.api('POST', '/boards', u.member, { name: 'Empty', lists: [] });
  assert.equal(await BoardList.countDocuments({ board: empty.body.data._id }), 0);
});

test('cards: members, global admins and superadmin can edit; non-members and view-only users cannot', async () => {
  const { u, listId } = await world();
  const body = { title: 'A card' };
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.viewer, body)).status, 403);   // no boards.edit
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.other, body)).status, 403);    // not on the board
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.member, body)).status, 201);
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.boardAdmin, body)).status, 201);
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.admin, body)).status, 201);    // isAdmin override
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.boss, body)).status, 201);     // superadmin bypass

  const card = await Card.findOne();
  assert.equal((await app.api('PUT', `/cards/${card._id}`, u.other, { title: 'hijack' })).status, 403);
  assert.equal((await app.api('PUT', `/cards/${card._id}`, u.member, { title: 'ok' })).status, 200);
});

test('board settings, labels, members and lists need a board admin (or isAdmin)', async () => {
  const { u, boardId } = await world();
  const attempts = (who) => Promise.all([
    app.api('PUT', `/boards/${boardId}`, who, { name: 'Renamed' }),
    app.api('POST', `/boards/${boardId}/lists`, who, { name: 'New list' }),
    app.api('POST', `/boards/${boardId}/labels`, who, { name: 'Bug', color: 'red' }),
    app.api('POST', `/boards/${boardId}/members`, who, { user: String(u.other._id) })
  ]);
  for (const who of [u.member, u.other, u.viewer]) {
    assert.deepEqual((await attempts(who)).map((r) => r.status), [403, 403, 403, 403]);
  }
  const ok = await attempts(u.boardAdmin);
  assert.deepEqual(ok.map((r) => r.status), [200, 201, 201, 201]);
  assert.equal((await app.api('PUT', `/boards/${boardId}`, u.admin, { name: 'By global admin' })).status, 200);
});

test('a board always keeps at least one admin', async () => {
  const { u, boardId } = await world();
  assert.equal((await app.api('PUT', `/boards/${boardId}/members/${u.boardAdmin._id}`, u.boardAdmin, { role: 'member' })).status, 400);
  assert.equal((await app.api('DELETE', `/boards/${boardId}/members/${u.boardAdmin._id}`, u.boardAdmin)).status, 400);
  // with a second admin the first can step down
  assert.equal((await app.api('PUT', `/boards/${boardId}/members/${u.member._id}`, u.boardAdmin, { role: 'admin' })).status, 200);
  assert.equal((await app.api('PUT', `/boards/${boardId}/members/${u.boardAdmin._id}`, u.boardAdmin, { role: 'member' })).status, 200);
  assert.equal((await app.api('DELETE', `/boards/${boardId}/members/${u.member._id}`, u.member)).status, 400); // now the last admin
});

test('delete: archived cards and lists need boards.delete AND board admin; boards are superadmin only and archived first', async () => {
  const { u, boardId, listId } = await world();
  const card = (await app.api('POST', `/lists/${listId}/cards`, u.member, { title: 'x' })).body.data;

  assert.equal((await app.api('DELETE', `/cards/${card._id}`, u.boardAdmin)).status, 400);        // not archived yet
  await app.api('POST', `/cards/${card._id}/archive`, u.member);
  assert.equal((await app.api('DELETE', `/cards/${card._id}`, u.member)).status, 403);            // has boards.delete but is not a board admin
  assert.equal((await app.api('DELETE', `/cards/${card._id}`, u.viewer)).status, 403);
  assert.equal((await app.api('DELETE', `/cards/${card._id}`, u.boardAdmin)).status, 200);

  assert.equal((await app.api('DELETE', `/lists/${listId}`, u.boardAdmin)).status, 400);          // list not archived
  await app.api('POST', `/lists/${listId}/archive`, u.boardAdmin);
  assert.equal((await app.api('DELETE', `/lists/${listId}`, u.member)).status, 403);
  assert.equal((await app.api('DELETE', `/lists/${listId}`, u.boardAdmin)).status, 200);

  assert.equal((await app.api('DELETE', `/boards/${boardId}`, u.boss)).status, 400);              // board not archived
  assert.equal((await app.api('POST', `/boards/${boardId}/archive`, u.member)).status, 403);
  assert.equal((await app.api('POST', `/boards/${boardId}/archive`, u.boardAdmin)).status, 200);
  assert.equal((await app.api('DELETE', `/boards/${boardId}`, u.boardAdmin)).status, 403);        // superadmin only
  assert.equal((await app.api('DELETE', `/boards/${boardId}`, u.admin)).status, 403);
  assert.equal((await app.api('DELETE', `/boards/${boardId}`, u.boss)).status, 200);
  assert.equal(await Board.countDocuments(), 0);
});

test('assignees must be board members; adding a person to the board needs a board admin', async () => {
  const { u, boardId, listId } = await world();
  const bad = await app.api('POST', `/lists/${listId}/cards`, u.member, { title: 'x', assignees: [String(u.other._id)] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /belong to this board/);
  assert.equal((await app.api('POST', `/boards/${boardId}/members`, u.member, { user: String(u.other._id) })).status, 403);
  await app.api('POST', `/boards/${boardId}/members`, u.boardAdmin, { user: String(u.other._id) });
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.member, { title: 'x', assignees: [String(u.other._id)] })).status, 201);
});

test('deactivated users stay on boards and cards for history but cannot be added', async () => {
  const { u, boardId, listId } = await world();
  const card = (await app.api('POST', `/lists/${listId}/cards`, u.member, { title: 'x', assignees: [String(u.member._id)] })).body.data;
  u.member.isActive = false;
  await u.member.save();
  const board = await Board.findById(boardId);
  assert.ok(board.members.some((m) => String(m.user) === String(u.member._id)));
  assert.equal(String((await Card.findById(card._id)).assignees[0]), String(u.member._id));
  assert.equal((await app.api('GET', `/boards/${boardId}`, u.member)).status, 401);               // they can no longer sign in
  const gone = await app.api('POST', `/boards/${boardId}/members`, u.boardAdmin, { user: String(u.member._id) });
  assert.equal(gone.status, 400);
});

test('edits on an archived board are refused until it is restored', async () => {
  const { u, boardId, listId } = await world();
  await app.api('POST', `/boards/${boardId}/archive`, u.boardAdmin);
  const r = await app.api('POST', `/lists/${listId}/cards`, u.member, { title: 'x' });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /archived/);
  assert.equal((await app.api('PUT', `/boards/${boardId}`, u.boardAdmin, { name: 'x' })).status, 400);
  await app.api('POST', `/boards/${boardId}/restore`, u.boardAdmin);
  assert.equal((await app.api('POST', `/lists/${listId}/cards`, u.member, { title: 'x' })).status, 201);
});

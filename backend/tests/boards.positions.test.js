// Fractional ordering for lists and cards. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const positions = require('../services/boards/positions');

const { mongoose, mkBoard, mkList, mkCard, mkUser, clearAll, models } = fx;
const { Card } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(clearAll);

const order = async (list) => (await Card.find({ list: list._id, archivedAt: null }).sort(positions.SORT)).map((c) => c.title);
const live = (board, list) => ({ board: board._id, list: list._id, archivedAt: null });

let n = 0;
async function fixture(titles) {
  n += 1;
  const u = await mkUser(`u${n}@x.com`);
  const board = await mkBoard({ members: [u] });
  const list = await mkList(board);
  const cards = [];
  for (const t of titles) cards.push(await mkCard(board, [u], { list, title: t, position: (cards.length + 1) * positions.STEP }));
  return { u, board, list, cards };
}

test('between(): first, last and midpoint', () => {
  assert.equal(positions.between(null, null), positions.STEP);
  assert.equal(positions.between(2048, null), 2048 + positions.STEP);
  assert.equal(positions.between(null, 1024), 0);
  assert.equal(positions.between(1024, 2048), 1536);
});

test('nextEndPosition: first item and after the last', async () => {
  const { board, list } = await fixture([]);
  assert.equal(await positions.nextEndPosition(Card, live(board, list)), 1024);
  await fixture(['x']);
  const f = await fixture(['a', 'b']);
  assert.equal(await positions.nextEndPosition(Card, live(f.board, f.list)), 3072);
});

test('insert first, last and between', async () => {
  const { board, list, cards, u } = await fixture(['a', 'b', 'c']);
  const [a, b, c] = cards;
  const first = await positions.resolvePosition(Card, live(board, list), { afterId: a._id });
  const middle = await positions.resolvePosition(Card, live(board, list), { beforeId: a._id, afterId: b._id });
  const last = await positions.resolvePosition(Card, live(board, list), { beforeId: c._id });
  assert.ok(first < a.position);
  assert.ok(middle > a.position && middle < b.position);
  assert.ok(last > c.position);
  await mkCard(board, [u], { list, title: 'first', position: first });
  await mkCard(board, [u], { list, title: 'mid', position: middle });
  await mkCard(board, [u], { list, title: 'last', position: last });
  assert.deepEqual(await order(list), ['first', 'a', 'mid', 'b', 'c', 'last']);
});

test('dropping into an empty list puts the card first', async () => {
  const f = await fixture(['a']);
  const empty = await mkList(f.board);
  assert.equal(await positions.resolvePosition(Card, live(f.board, empty), {}), positions.STEP);
});

test('moves ignore the card itself, so a drop next to its old slot resolves', async () => {
  const { board, list, cards } = await fixture(['a', 'b', 'c']);
  const [a, b, c] = cards;
  const pos = await positions.resolvePosition(Card, live(board, list), { beforeId: c._id, movingId: a._id });
  await Card.updateOne({ _id: a._id }, { position: pos });
  assert.deepEqual(await order(list), ['b', 'c', 'a']);
  void b;
});

test('rebalances when the gap collapses, and keeps order', async () => {
  const { board, list, cards, u } = await fixture(['a', 'b']);
  const [a, b] = cards;
  await Card.updateOne({ _id: a._id }, { position: 1 });
  await Card.updateOne({ _id: b._id }, { position: 1 + 1e-9 });
  const pos = await positions.resolvePosition(Card, live(board, list), { beforeId: a._id, afterId: b._id });
  const gap = await Card.find({ list: list._id }).sort(positions.SORT);
  assert.ok(gap[1].position - gap[0].position >= 1000, 'list was rebalanced to even spacing');
  assert.ok(pos > gap[0].position && pos < gap[1].position);
  await mkCard(board, [u], { list, title: 'between', position: pos });
  assert.deepEqual(await order(list), ['a', 'between', 'b']);
});

test('equal positions resolve deterministically by _id', async () => {
  const { list, cards } = await fixture(['a', 'b', 'c']);
  await Card.updateMany({ list: list._id }, { position: 5 });
  const first = await order(list);
  const second = await order(list);
  assert.deepEqual(first, second);
  assert.deepEqual(first, [...cards].sort((x, y) => String(x._id).localeCompare(String(y._id))).map((c) => c.title));
});

test('a neighbour that is not in the container is a 409 (stale view)', async () => {
  const f = await fixture(['a']);
  const other = await fixture(['z']);
  await assert.rejects(
    positions.resolvePosition(Card, live(f.board, f.list), { beforeId: other.cards[0]._id }),
    (e) => e.statusCode === 409
  );
});

test('concurrent moves never lose a card', async () => {
  const { board, list, cards } = await fixture(['a', 'b', 'c', 'd', 'e', 'f']);
  const moves = cards.map((card, i) => positions.resolvePosition(Card, live(board, list), {
    beforeId: cards[(i + 2) % cards.length]._id, movingId: card._id
  }).then((pos) => Card.updateOne({ _id: card._id }, { position: pos })));
  await Promise.all(moves);
  const titles = await order(list);
  assert.equal(titles.length, 6);
  assert.deepEqual([...titles].sort(), ['a', 'b', 'c', 'd', 'e', 'f']);
});

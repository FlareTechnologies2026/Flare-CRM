// The daily job that archives (never deletes) completed cards, and the open-card definition. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { archiveDoneCards } = require('../jobs/archiveDoneCards');
const { openCardFilter } = require('../services/boards/queries');

const { mongoose, mkUser, mkBoard, mkList, mkCard, clearAll, models } = fx;
const { Card, CardActivity } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(clearAll);

const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);

test('archiveDoneCards: archives completed cards older than 10 days, keeps them, leaves recent and open ones', async () => {
  const u = await mkUser('u@x.com');
  const board = await mkBoard({ members: [u] });
  const old = await mkCard(board, [u], { doneAt: daysAgo(11) });
  const recent = await mkCard(board, [u], { doneAt: daysAgo(3) });
  const open = await mkCard(board, [u]);
  const already = await mkCard(board, [u], { doneAt: daysAgo(30), archivedAt: daysAgo(5) });

  const r = await archiveDoneCards();
  assert.equal(r.archived, 1);
  assert.equal(await Card.countDocuments(), 4, 'nothing is deleted');
  const o = await Card.findById(old._id);
  assert.ok(o.archivedAt);
  assert.equal(o.archivedBy, null);
  assert.equal((await Card.findById(recent._id)).archivedAt, null);
  assert.equal((await Card.findById(open._id)).archivedAt, null);
  assert.equal((await Card.findById(already._id)).archivedAt.getTime() < Date.now() - 4 * 86_400_000, true, 'an already archived card is not touched');
  const act = await CardActivity.findOne({ card: old._id, type: 'card_archived' });
  assert.equal(act.data.auto, true);
  assert.equal((await archiveDoneCards()).archived, 0, 'a second run does nothing');
});

test('archiveDoneCards: the number of days is configurable', async () => {
  const u = await mkUser('u@x.com');
  const board = await mkBoard({ members: [u] });
  await mkCard(board, [u], { doneAt: daysAgo(4) });
  assert.equal((await archiveDoneCards({ days: 10 })).archived, 0);
  assert.equal((await archiveDoneCards({ days: 3 })).archived, 1);
});

test('open card definition: not complete, not archived, on a board and list that are not archived', async () => {
  const u = await mkUser('u@x.com');
  const live = await mkBoard({ members: [u] });
  const dead = await mkBoard({ archivedAt: new Date(), members: [u] });
  const archivedList = await mkList(live, { archivedAt: new Date() });
  const a = await mkCard(live, [u]);
  await mkCard(live, [u], { doneAt: new Date() });
  await mkCard(live, [u], { archivedAt: new Date() });
  await mkCard(dead, [u]);
  await mkCard(live, [u], { list: archivedList });
  const found = await Card.find(await openCardFilter({ assignees: u._id }));
  assert.deepEqual(found.map((c) => String(c._id)), [String(a._id)]);
});

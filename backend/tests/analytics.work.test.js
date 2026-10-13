// Work context, delivery and lead-flow queries behind Team and Reports. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const work = require('../services/analytics/work');
const periods = require('../services/kpi/periods');
const Leave = require('../models/Leave');

const { mongoose, mkUser, mkBoard, mkCard, mkLead, mkInvestor, mkCompletion, clearAll } = fx;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await clearAll(); await Leave.deleteMany({}); });

const NOW = new Date('2026-10-15T06:30:00Z');
const OCT = periods.getPeriod('monthly', NOW);
const past = new Date('2026-10-10T00:00:00Z');
const future = new Date('2026-10-30T00:00:00Z');

test('workContext: open and overdue cards and active boards per person; archived boards, archived cards and done cards are ignored', async () => {
  const a = await mkUser('a@x.com');
  const b = await mkUser('b@x.com');
  const live = await mkBoard({ members: [{ user: a, role: 'admin' }, b] });
  const dead = await mkBoard({ archivedAt: new Date(), members: [a] });
  await mkCard(live, [a], { deadline: past });                                  // overdue
  await mkCard(live, [a, b], { deadline: future });                             // open, shared
  await mkCard(live, [a], { status: 'done', deadline: past });                  // finished: not open
  await mkCard(dead, [a], { deadline: past });                                  // archived board: ignored
  await mkCard(live, [a], { archivedAt: new Date(), deadline: past });          // archived card: ignored
  await mkCard(live, [a]);                                                      // open, no deadline: never overdue

  const ctx = await work.workContext([a._id, b._id], NOW);
  assert.deepEqual(ctx.get(String(a._id)), { openCards: 3, overdueCards: 1, activeBoards: 1 });
  assert.deepEqual(ctx.get(String(b._id)), { openCards: 1, overdueCards: 0, activeBoards: 1 });
  assert.deepEqual((await work.workContext([], NOW)).size, 0);
});

test('myBoardPeople: members and open-card assignees of the boards the viewer administers; not archived boards', async () => {
  const admin = await mkUser('admin@x.com');
  const member = await mkUser('member@x.com');
  const helper = await mkUser('helper@x.com');
  const stranger = await mkUser('stranger@x.com');
  const board = await mkBoard({ members: [{ user: admin, role: 'admin' }, member] });
  await mkCard(board, [helper]);
  await mkCard(board, [stranger], { status: 'done' });                           // finished cards don't count
  await mkBoard({ members: [{ user: stranger, role: 'admin' }] });             // someone else's board
  await mkBoard({ archivedAt: new Date(), members: [{ user: admin, role: 'admin' }, stranger] });

  const r = await work.myBoardPeople(admin._id);
  assert.equal(r.available, true);
  assert.deepEqual([...r.ids].sort(), [admin, member, helper].map((u) => String(u._id)).sort());
  assert.equal((await work.myBoardPeople(member._id)).available, false);        // administers nothing
});

test('personWork: overdue cards, completions in the period, their boards with counts, leave overlapping the period edges', async () => {
  const u = await mkUser('u@x.com');
  const board = await mkBoard({ name: 'Alpha', members: [{ user: u, role: 'admin' }] });
  await mkCard(board, [u], { title: 'Late card', deadline: new Date('2026-10-12T06:30:00Z') });
  await mkCompletion([u], new Date('2026-10-05T10:00:00Z'), null, { board: board._id });
  await mkCompletion([u], new Date('2026-09-30T10:00:00Z'));                    // September: outside
  const mkLeave = (startDate, endDate, over = {}) => Leave.create({ user: u._id, leaveType: 'monthly_paid', startDate, endDate, days: 1, reason: 'x', status: 'Approved', ...over });
  await mkLeave(new Date('2026-10-14T00:00:00Z'), new Date('2026-10-15T00:00:00Z'));
  await mkLeave(new Date('2026-09-20T00:00:00Z'), new Date('2026-09-30T00:00:00Z'));          // ends before the period
  await mkLeave(new Date('2026-10-20T00:00:00Z'), new Date('2026-10-21T00:00:00Z'), { status: 'Pending' }); // not approved
  await mkLeave(new Date('2026-09-28T00:00:00Z'), new Date('2026-10-01T00:00:00Z'));          // reaches into the period

  const w = await work.personWork(u._id, OCT, NOW);
  assert.equal(w.overdueCards.length, 1);
  assert.equal(w.overdueCards[0].title, 'Late card');
  assert.equal(w.overdueCards[0].daysOverdue, 3);
  assert.equal(w.overdueCards[0].boardName, 'Alpha');
  assert.equal(w.completed.count, 1);
  assert.equal(w.completed.rows[0].board, 'Alpha');
  assert.equal(w.boards.length, 1);
  assert.deepEqual([w.boards[0].name, w.boards[0].role, w.boards[0].openCards, w.boards[0].overdueCards], ['Alpha', 'admin', 1, 1]);
  assert.equal(w.leave.length, 2);
});

test('deliveryReport: pooled on-time rate, a shared card counts fully for each assignee, overdue now, unknown board bucket', async () => {
  const a = await mkUser('a@x.com');
  const b = await mkUser('b@x.com');
  const board = await mkBoard({ name: 'Alpha' });
  const day = (d) => new Date(`2026-10-${d}T10:00:00Z`);
  await mkCompletion([a], day('05'), day('06'), { board: board._id });         // on time
  await mkCompletion([a], day('07'), day('06'), { board: board._id });         // late
  await mkCompletion([a, b], day('08'), day('09'), { board: board._id });      // shared, on time
  await mkCompletion([b], day('09'), null, { board: board._id });              // no deadline
  await mkCompletion([b], day('10'), null, { board: null });                   // history of a deleted project
  await mkCard(board, [b], { deadline: past });

  const r = await work.deliveryReport({ period: OCT, now: NOW });
  const alpha = r.byBoard.find((x) => x.name === 'Alpha');
  assert.deepEqual([alpha.completed, alpha.withDeadline, alpha.onTime, alpha.onTimePct, alpha.overdueNow], [4, 3, 2, 66.7, 1]);
  const unknown = r.byBoard.find((x) => x.name === 'Unknown board');
  assert.deepEqual([unknown.boardId, unknown.completed], [null, 1]);
  const pa = r.byPerson.find((x) => x.userId === String(a._id));
  const pb = r.byPerson.find((x) => x.userId === String(b._id));
  assert.deepEqual([pa.completed, pa.onTimePct], [3, 66.7]);
  assert.deepEqual([pb.completed, pb.withDeadline, pb.overdueNow], [3, 1, 1]);
  assert.equal(r.overdueNow.length, 1);
  assert.ok(r.cardHistoryStart);

  const only = await work.deliveryReport({ period: OCT, ownerId: String(a._id), now: NOW });
  assert.equal(only.byPerson.length, 1);
  assert.equal(only.overdueNow.length, 0);

  const one = await work.deliveryReport({ period: OCT, boardId: String(board._id), now: NOW });
  assert.equal(one.byBoard.length, 1);
});

test('leadFlow: investors and inactive leads are excluded, uncategorised is its own bucket, won is by wonDate', async () => {
  const prev = periods.shiftPeriod('monthly', OCT.start, -1);
  const inOct = (d) => new Date(`2026-10-${d}T10:00:00Z`);
  await mkLead({ source: 'website', category: 'general_marketing', createdAt: inOct('03') });
  await mkLead({ source: 'website', category: 'custom_development', createdAt: inOct('04') });
  await mkLead({ source: 'referral', category: undefined, createdAt: inOct('05') });            // legacy: no category
  await mkLead({ source: 'website', isActive: false, createdAt: inOct('06') });                  // deleted
  await mkLead({ source: 'website', createdAt: new Date('2026-09-10T10:00:00Z') });             // September
  await mkLead({ source: 'website', stage: 'won', wonDate: inOct('07'), createdAt: new Date('2026-08-01T10:00:00Z') });
  await mkInvestor();                                                                            // never a lead

  const f = await work.leadFlow({ period: OCT, previousPeriod: prev });
  assert.equal(f.created.total, 3);
  assert.deepEqual(f.created.bySource.map((x) => [x.key, x.count]), [['website', 2], ['referral', 1]]);
  assert.deepEqual(Object.fromEntries(f.created.byCategory.map((x) => [x.key, x.count])), { general_marketing: 1, custom_development: 1, uncategorised: 1 });
  assert.equal(f.won.total, 1);
  assert.equal(f.previous.created.total, 1);
});

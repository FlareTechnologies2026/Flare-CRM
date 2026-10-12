// Work context, delivery and lead-flow queries behind Team and Reports. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const work = require('../services/analytics/work');
const periods = require('../services/kpi/periods');
const Leave = require('../models/Leave');

const { mongoose, mkUser, mkProject, mkCard, mkLead, mkInvestor, mkCompletion, clearAll, models } = fx;
const { Project } = models;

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

test('workContext: open and overdue cards and active projects per person; inactive projects and done cards are ignored', async () => {
  const a = await mkUser('a@x.com');
  const b = await mkUser('b@x.com');
  const live = await mkProject({ projectManager: a._id, team: [{ user: b._id, role: 'developer', isActive: true }] });
  const dead = await mkProject({ isActive: false });
  await mkCard(live, [a], { status: 'todo', deadline: past });                 // overdue
  await mkCard(live, [a, b], { status: 'in_progress', deadline: future });      // open, shared
  await mkCard(live, [a], { status: 'done', deadline: past });                  // finished: not open
  await mkCard(dead, [a], { status: 'todo', deadline: past });                  // inactive project: ignored
  await mkCard(live, [a], { status: 'todo' });                                  // open, no deadline: never overdue

  const ctx = await work.workContext([a._id, b._id], NOW);
  assert.deepEqual(ctx.get(String(a._id)), { openCards: 3, overdueCards: 1, activeProjects: 1 });
  assert.deepEqual(ctx.get(String(b._id)), { openCards: 1, overdueCards: 0, activeProjects: 1 });
  assert.deepEqual((await work.workContext([], NOW)).size, 0);
});

test('myProjectPeople: the PM, active members and open-card assignees of the projects they manage; not inactive members', async () => {
  const pm = await mkUser('pm@x.com');
  const member = await mkUser('member@x.com');
  const left = await mkUser('left@x.com');
  const helper = await mkUser('helper@x.com');
  const stranger = await mkUser('stranger@x.com');
  const p = await mkProject({ projectManager: pm._id, team: [{ user: member._id, role: 'developer', isActive: true }, { user: left._id, role: 'developer', isActive: false }] });
  await mkCard(p, [helper], { status: 'todo' });
  await mkCard(p, [stranger], { status: 'done' });                              // finished cards don't count
  await mkProject({ projectManager: stranger._id });                            // someone else's project

  const r = await work.myProjectPeople(pm._id);
  assert.equal(r.available, true);
  assert.deepEqual([...r.ids].sort(), [pm, member, helper].map((u) => String(u._id)).sort());
  assert.equal((await work.myProjectPeople(member._id)).available, false);      // manages nothing
});

test('personWork: overdue cards, completions in the period, active projects with health, leave overlapping the period edges', async () => {
  const u = await mkUser('u@x.com');
  const p = await mkProject({ projectManager: u._id });
  await mkCard(p, [u], { title: 'Late card', status: 'todo', deadline: new Date('2026-10-12T06:30:00Z') });
  await mkCompletion([u], new Date('2026-10-05T10:00:00Z'));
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
  assert.equal(w.completed.count, 1);
  assert.equal(w.activeProjects.length, 1);
  assert.equal(w.activeProjects[0].role, 'manager');
  assert.equal(w.activeProjects[0].deadlineHealth, 80);                          // 3 full days late: (3 + 1) x 5% off, as on the project page
  assert.equal(w.leave.length, 2);
});

test('deliveryReport: pooled on-time rate, a shared card counts fully for each assignee, overdue now', async () => {
  const a = await mkUser('a@x.com');
  const b = await mkUser('b@x.com');
  const proj = await mkProject({ name: 'Alpha' });
  const day = (d) => new Date(`2026-10-${d}T10:00:00Z`);
  await mkCompletion([a], day('05'), day('06'), { project: proj._id });         // on time
  await mkCompletion([a], day('07'), day('06'), { project: proj._id });         // late
  await mkCompletion([a, b], day('08'), day('09'), { project: proj._id });      // shared, on time
  await mkCompletion([b], day('09'), null, { project: proj._id });              // no deadline
  await mkCard(proj, [b], { status: 'todo', deadline: past });

  const r = await work.deliveryReport({ period: OCT, now: NOW });
  const project = r.byProject.find((x) => x.name === 'Alpha');
  assert.deepEqual([project.completed, project.withDeadline, project.onTime, project.onTimePct, project.overdueNow], [4, 3, 2, 66.7, 1]);
  const pa = r.byPerson.find((x) => x.userId === String(a._id));
  const pb = r.byPerson.find((x) => x.userId === String(b._id));
  assert.deepEqual([pa.completed, pa.onTimePct], [3, 66.7]);
  assert.deepEqual([pb.completed, pb.withDeadline, pb.overdueNow], [2, 1, 1]);
  assert.equal(r.overdueNow.length, 1);
  assert.ok(r.cardHistoryStart);

  const only = await work.deliveryReport({ period: OCT, ownerId: String(a._id), now: NOW });
  assert.equal(only.byPerson.length, 1);
  assert.equal(only.overdueNow.length, 0);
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
  assert.equal(Project.modelName, 'Project');
});

// Projects -> Boards migration: dry run, apply, idempotency, rollback. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const migration = require('../scripts/migrate-projects-to-boards');
const Project = require('../models/Project');
const Role = require('../models/Role');
const Meeting = require('../models/Meeting');

const { mongoose, mkUser, oid, clearAll, models } = fx;
const { Board, BoardList, Card, CardCompletion, CardComment, User, KpiDefinition } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await clearAll();
  await Promise.all([Project.deleteMany({}), Role.deleteMany({}), Meeting.deleteMany({})]);
});

const mkProject = (over = {}) => {
  const n = Math.floor(Math.random() * 1e9);
  return Project.create({ name: `Project ${n}`, code: `P-${n}`, client: oid(), startDate: new Date('2026-01-01'), status: 'in_progress', isActive: true, ...over });
};
// an old-shape card: project + status, no board
const mkOldCard = (project, assignees, over = {}) => Card.create({
  title: `Old ${Math.random()}`, project: project && project._id, status: 'todo', createdBy: (assignees[0] && assignees[0]._id) || oid(),
  assignees: assignees.map((a) => a._id), ...over
});

// A realistic old world: every project status, an inactive project, cards in each status, a done card with no doneAt,
// an orphan card, a non-member assignee, a file link, permissions and a meeting.
async function oldWorld() {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const pm = await mkUser('pm@x.com', { permissions: ['projects.view', 'projects.edit'] });
  const dev = await mkUser('dev@x.com', { permissions: ['projects.view'] });
  const outsider = await mkUser('outsider@x.com');
  const active = await mkProject({ name: 'Active', projectManager: pm._id, team: [{ user: dev._id, role: 'developer', isActive: true }], notes: 'remember this' });
  const done = await mkProject({ name: 'Finished', status: 'completed', projectManager: pm._id });
  const cancelled = await mkProject({ name: 'Cancelled', status: 'cancelled' });
  const inactive = await mkProject({ name: 'Deleted', isActive: false, projectManager: pm._id });
  const t0 = new Date('2026-03-01T10:00:00Z');
  const c1 = await mkOldCard(active, [dev], { title: 'First', status: 'todo', createdAt: t0, fileLink: 'https://example.com/spec' });
  const c2 = await mkOldCard(active, [dev], { title: 'Second', status: 'todo', createdAt: new Date(t0.getTime() + 1000) });
  const c3 = await mkOldCard(active, [dev, outsider], { title: 'Doing', status: 'in_progress', deadline: new Date('2026-12-01') });
  const c4 = await mkOldCard(active, [dev], { title: 'Finished work', status: 'done', doneAt: new Date('2026-09-10') });
  const noDone = await mkOldCard(done, [pm], { title: 'Done no time', status: 'done' });
  const orphan = await mkOldCard({ _id: oid() }, [pm], { title: 'Orphan' });
  await CardCompletion.create({ card: c4._id, project: active._id, title: 'Finished work', assignees: [dev._id], doneAt: new Date('2026-09-10'), onTime: null });
  await CardCompletion.create({ card: oid(), project: oid(), title: 'From a deleted project', assignees: [dev._id], doneAt: new Date('2026-09-11'), onTime: null });
  await Role.collection.insertOne({ key: 'custom', name: 'Custom', permissions: ['projects.view', 'projects.create'], isBuiltIn: false });
  await Meeting.collection.insertOne({ title: 'Kickoff', project: active._id, startTime: new Date(), endTime: new Date() });
  return { boss, pm, dev, outsider, active, done, cancelled, inactive, c1, c2, c3, c4, noDone, orphan };
}

const snapshot = async () => ({
  boards: await Board.countDocuments(), lists: await BoardList.countDocuments(),
  cardsWithBoard: await Card.countDocuments({ board: { $ne: null } }),
  projects: JSON.stringify(await Project.find().sort({ _id: 1 }).lean()),
  cards: JSON.stringify((await Card.collection.find({}, { projection: { project: 1, status: 1, fileLink: 1 } }).sort({ _id: 1 }).toArray()))
});

test('dry run writes nothing but reports what it would do', async () => {
  await oldWorld();
  const before = await snapshot();
  const report = await migration.run({ apply: false });
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.blocked, null);
  assert.equal(report.preflight.projects, 4);
  assert.equal(report.preflight.projectsByStatus.completed, 1);
  assert.equal(report.preflight.orphanCards, 1);
  assert.equal(report.steps.boards.boardsCreated, 4);
  assert.equal(report.steps.cards.migrated, 6);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await User.countDocuments({ permissions: 'boards.view' }), 0);
});

test('apply refuses while an active KPI uses a retired metric, unless overridden', async () => {
  await oldWorld();
  await KpiDefinition.create({ name: 'PM health', description: 'x', source: 'auto', metricKey: 'pm_projects_avg_health', unit: 'percent', direction: 'higher_is_better', accumulates: false });
  const blocked = await migration.run({ apply: true });
  assert.match(blocked.blocked, /retired metric/);
  assert.equal(await Board.countDocuments(), 0);
  await KpiDefinition.updateOne({ metricKey: 'pm_projects_avg_health' }, { isArchived: true });
  const ok = await migration.run({ apply: true });
  assert.equal(ok.blocked, null);
  assert.equal(await Board.countDocuments() > 0, true);
});

test('apply: boards, lists, members, archived flags, card placement, order, links, ledger, permissions, meeting', async () => {
  const w = await oldWorld();
  const report = await migration.run({ apply: true });
  assert.equal(report.blocked, null);

  // boards: one per project plus the orphan board
  assert.equal(await Board.countDocuments(), 5);
  const active = await Board.findOne({ legacyProject: w.active._id });
  assert.equal(active.name, 'Active');
  assert.equal(active.archivedAt, null);
  assert.match(active.description, /Notes \(from project\)\nremember this/);
  assert.equal(active.members.find((m) => String(m.user) === String(w.pm._id)).role, 'admin');
  assert.equal(active.members.find((m) => String(m.user) === String(w.dev._id)).role, 'member');
  assert.ok(active.members.some((m) => String(m.user) === String(w.outsider._id)), 'a non-member assignee is added so the assignment stays visible');
  assert.ok(report.anomalies.some((a) => /not on the board/.test(a)));

  // closed or inactive projects become archived boards, active ones stay open
  for (const [p, archived] of [[w.done, true], [w.cancelled, true], [w.inactive, true], [w.active, false]]) {
    assert.equal(Boolean((await Board.findOne({ legacyProject: p._id })).archivedAt), archived);
  }

  // lists
  const lists = await BoardList.find({ board: active._id }).sort({ position: 1 });
  assert.deepEqual(lists.map((l) => [l.name, l.requireDueDate, l.completesCards]), [['To Do', false, false], ['In Progress', true, false], ['Done', false, true]]);

  // cards: same _id, placed by status, in creation order, links from fileLink, legacy kept
  const first = await Card.findById(w.c1._id);
  const second = await Card.findById(w.c2._id);
  assert.equal(String(first.list), String(lists[0]._id));
  assert.ok(first.position < second.position);
  assert.equal(first.links.length, 1);
  assert.equal(first.links[0].url, 'https://example.com/spec');
  assert.equal(String((await Card.findById(w.c3._id)).list), String(lists[1]._id));
  assert.equal(String((await Card.findById(w.c4._id)).list), String(lists[2]._id));
  assert.equal(first.legacy.status, 'todo');
  assert.equal(String(first.legacy.project), String(w.active._id));
  assert.equal(first.status, 'todo', 'legacy status is not unset');
  assert.equal(first.fileLink, 'https://example.com/spec', 'fileLink is not unset');

  // a Done card without doneAt gets one
  assert.ok((await Card.findById(w.noDone._id)).doneAt);
  assert.ok(report.anomalies.some((a) => /without a completion time/.test(a)));

  // the orphan lands on the orphan board
  const orphanBoard = await Board.findOne({ 'legacy.orphans': true });
  assert.equal(String((await Card.findById(w.orphan._id)).board), String(orphanBoard._id));
  assert.equal(await Card.countDocuments({ board: null }), 0);

  // ledger: known projects get a board, deleted ones keep none
  assert.equal(String((await CardCompletion.findOne({ card: w.c4._id })).board), String(active._id));
  assert.equal((await CardCompletion.findOne({ title: 'From a deleted project' })).board, null);

  // permissions copied (not moved) onto users and roles
  const pm = await User.findById(w.pm._id);
  assert.ok(pm.permissions.includes('boards.view') && pm.permissions.includes('boards.edit') && !pm.permissions.includes('boards.create'));
  assert.ok(pm.permissions.includes('projects.view'), 'projects.* stays until the cleanup script');
  const role = await Role.collection.findOne({ key: 'custom' });
  assert.deepEqual([...role.permissions].sort(), ['boards.create', 'boards.view', 'projects.create', 'projects.view']);

  // meeting
  assert.equal(String((await Meeting.collection.findOne({ title: 'Kickoff' })).board), String(active._id));

  // the projects collection is untouched
  assert.equal(await Project.countDocuments(), 4);
});

test('a re-run is a no-op', async () => {
  await oldWorld();
  await migration.run({ apply: true });
  const before = await snapshot();
  const again = await migration.run({ apply: true });
  assert.equal(again.steps.boards.boardsCreated, 0);
  assert.equal(again.steps.boards.boardsSkipped, 4);
  assert.equal(again.steps.cards.migrated, 0);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await Board.countDocuments(), 5);
});

test('rollback restores the pre-migration state', async () => {
  const w = await oldWorld();
  const before = await snapshot();
  await migration.run({ apply: true });
  const rb = await migration.rollback({});
  assert.equal(rb.blocked, null);
  assert.equal(await Board.countDocuments(), 0);
  assert.equal(await BoardList.countDocuments(), 0);
  const c = await Card.collection.findOne({ _id: w.c1._id });
  assert.equal(c.board, undefined);
  assert.equal(c.legacy, undefined);
  assert.equal(c.status, 'todo');
  assert.equal(c.fileLink, 'https://example.com/spec');
  assert.equal((await CardCompletion.collection.findOne({ card: w.c4._id })).board, undefined);
  const pm = await User.findById(w.pm._id);
  assert.ok(!pm.permissions.some((p) => p.startsWith('boards.')));
  assert.ok(pm.permissions.includes('projects.view'));
  const after = await snapshot();
  assert.equal(after.projects, before.projects);
  assert.equal(after.cards, before.cards);

  // and it can be applied again
  await migration.run({ apply: true });
  assert.equal(await Board.countDocuments(), 5);
});

test('rollback refuses once new data exists, unless forced', async () => {
  const w = await oldWorld();
  await migration.run({ apply: true });
  const board = await Board.findOne({ legacyProject: w.active._id });
  await CardComment.create({ card: w.c1._id, board: board._id, author: w.dev._id, body: 'hello' });
  const refused = await migration.rollback({});
  assert.match(refused.blocked, /new data exists/);
  assert.equal(await Board.countDocuments(), 5);

  const newBoard = await Board.create({ name: 'Brand new', createdBy: w.boss._id, members: [{ user: w.boss._id, role: 'admin' }] });
  assert.match((await migration.rollback({})).blocked, /new board/);
  assert.ok(newBoard);

  const forced = await migration.rollback({ forceRollback: true });
  assert.equal(forced.blocked, null);
  assert.equal(await Board.countDocuments(), 0);
});

test('cleanup: refuses while a card has no board; otherwise removes legacy fields and projects.* permissions; the projects collection stays', async () => {
  const cleanup = require('../scripts/cleanup-legacy-projects');
  const w = await oldWorld();
  assert.match((await cleanup.run({ apply: true })).blocked, /Run the migration first/);   // nothing migrated yet
  assert.equal((await Card.collection.findOne({ _id: w.c1._id })).status, 'todo');

  await migration.run({ apply: true });
  const dry = await cleanup.run({ apply: false });
  assert.equal(dry.mode, 'dry-run');
  assert.ok(dry.cards.affected > 0);
  assert.equal((await Card.collection.findOne({ _id: w.c1._id })).status, 'todo', 'a dry run writes nothing');

  await cleanup.run({ apply: true });
  const c = await Card.collection.findOne({ _id: w.c1._id });
  assert.equal(c.status, undefined);
  assert.equal(c.project, undefined);
  assert.equal(c.fileLink, undefined);
  assert.equal(String(c.board.constructor.name), 'ObjectId');
  assert.equal(c.legacy.status, 'todo', 'the legacy snapshot is kept');
  assert.equal(c.links.length, 1);
  const pm = await User.findById(w.pm._id);
  assert.ok(pm.permissions.includes('boards.view') && !pm.permissions.some((p) => p.startsWith('projects.')));
  assert.equal(await Project.countDocuments(), 4, 'the projects collection is never dropped');
});

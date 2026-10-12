// KPI services end to end against an in-memory MongoDB: role sync, definitions and locking, manual entries and their
// windows, closing periods, one read path for every screen, the card/project instrumentation, user lifecycle hooks and
// route-level permissions. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const assignmentsSvc = require('../services/kpi/assignments');
const periods = require('../services/kpi/periods');

const { mongoose, mkUser, mkProject, mkCard, mkCompletion, clearAll, models } = fx;
const { User, Project, Card, CardCompletion, AuditLog, KpiAssignment, KpiPeriodResult, KpiDefinition } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init(), CardCompletion.init()]); // build the unique indexes the tests rely on
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(clearAll);

const NOW = new Date('2026-10-15T06:30:00Z');       // 15 Oct 2026, noon IST
const NOV = new Date('2026-11-01T19:00:00Z');       // the daily job, 00:30 IST on 2 Nov
const OCT_START = periods.getPeriod('monthly', NOW).start;
const boss = () => mkUser('boss@x.com', { role: 'superadmin' });
const designer = (email = 'des@x.com', over = {}) => mkUser(email, { jobRole: 'graphic_designer', ...over });
const poster = (email = 'poster@x.com', over = {}) => mkUser(email, { jobRole: 'social_media_manager', ...over });

const manualDef = (actor, over = {}) => definitions.create(actor, {
  name: 'Posts published', description: 'Keeps the channels active', source: 'manual', unit: 'count', direction: 'higher_is_better',
  accumulates: true, frequency: 'monthly', defaultTarget: 20, jobRole: 'social_media_manager', ...over
}, NOW).then((r) => r.definition);
const autoDef = (actor, over = {}) => definitions.create(actor, {
  name: 'Cards completed', description: 'Steady delivery', source: 'auto', metricKey: 'cards_completed', frequency: 'monthly', defaultTarget: 25, jobRole: 'graphic_designer', ...over
}, NOW).then((r) => r.definition);
const assignmentOf = (user, def) => KpiAssignment.findOne({ owner: user._id, definition: def._id, isActive: true });
const resultOf = (assignment, periodStart = OCT_START) => KpiPeriodResult.findOne({ assignment: assignment._id, periodStart });

// ---- role assignment sync -----------------------------------------------------------------------------------------
test('syncDefinition assigns every active, non-service user of the role with the default target; idempotent and race-safe', async () => {
  const actor = await boss();
  const d1 = await designer('d1@x.com');
  const d2 = await designer('d2@x.com');
  await designer('gone@x.com', { isActive: false });
  await designer('bot@x.com', { isServiceAccount: true });
  await mkUser('dev@x.com', { jobRole: 'sde' });
  await mkUser('none@x.com');

  const def = await autoDef(actor);
  const list = await KpiAssignment.find({ definition: def._id });
  assert.deepEqual(list.map((a) => String(a.owner)).sort(), [String(d1._id), String(d2._id)].sort());
  assert.ok(list.every((a) => a.origin === 'role' && a.target === 25 && a.isActive));
  assert.equal(await KpiPeriodResult.countDocuments({ definition: def._id }), 2); // the current period exists at once
  assert.ok((await resultOf(list[0])).effectiveStart.getTime() >= OCT_START.getTime());

  await assignmentsSvc.syncDefinition(def, { now: NOW });
  await Promise.all([assignmentsSvc.syncDefinition(def, { now: NOW }), assignmentsSvc.syncDefinition(def, { now: NOW })]);
  assert.equal(await KpiAssignment.countDocuments({ definition: def._id }), 2);
  assert.equal(await KpiPeriodResult.countDocuments({ definition: def._id }), 2);
});

test('syncUser: a role change ends the old role KPIs and creates the new ones, keeping individual assignments; deactivation ends everything', async () => {
  const actor = await boss();
  const des = await autoDef(actor, { name: 'Designer KPI' });
  const dev = await autoDef(actor, { name: 'Dev KPI', jobRole: 'sde' });
  const indiv = await manualDef(actor, { name: 'Special', jobRole: null });
  const u = await designer('u@x.com');
  await assignmentsSvc.syncUser(u, { now: NOW });
  await assignmentsSvc.addIndividual(actor, indiv, u._id, 5, NOW);
  assert.ok(await assignmentOf(u, des));
  assert.equal(await assignmentOf(u, dev), null);

  u.jobRole = 'sde';
  await u.save();
  const res = await assignmentsSvc.syncUser(u, { now: NOW });
  assert.deepEqual([res.ended, res.created], [1, 1]);
  assert.equal(await assignmentOf(u, des), null);                       // old role KPI ended...
  assert.ok((await KpiAssignment.findOne({ owner: u._id, definition: des._id })).endedAt);   // ...with its history kept
  assert.ok(await assignmentOf(u, dev));
  assert.ok(await assignmentOf(u, indiv));                               // individual KPI untouched
  assert.equal((await assignmentsSvc.syncUser(u, { now: NOW })).created, 0); // idempotent

  u.jobRole = null; await u.save();
  await assignmentsSvc.syncUser(u, { now: NOW });
  assert.equal(await assignmentOf(u, dev), null);
  assert.ok(await assignmentOf(u, indiv));

  u.isActive = false; await u.save();
  await assignmentsSvc.syncUser(u, { now: NOW });
  assert.equal(await KpiAssignment.countDocuments({ owner: u._id, isActive: true }), 0);

  u.isActive = true; u.jobRole = 'graphic_designer'; await u.save();
  await assignmentsSvc.syncUser(u, { now: NOW });                        // reactivated: role KPIs come back
  assert.ok(await assignmentOf(u, des));
});

// ---- definitions: locking and archiving ---------------------------------------------------------------------------------
test('definition rules: auto fields come from the catalogue; locked fields are free before results and refused after', async () => {
  const actor = await boss();
  const auto = await definitions.create(actor, { name: 'Auto', description: 'why', source: 'auto', metricKey: 'cards_on_time_rate', unit: 'currency', direction: 'lower_is_better', accumulates: true }, NOW);
  assert.deepEqual([auto.definition.unit, auto.definition.direction, auto.definition.accumulates], ['percent', 'higher_is_better', false]); // client values ignored
  await assert.rejects(definitions.create(actor, { name: 'x', description: 'y', source: 'auto', metricKey: 'nope' }, NOW), /Choose a metric/);
  await assert.rejects(definitions.create(actor, { name: 'x', description: 'y', source: 'manual' }, NOW), /Choose a unit/);
  await assert.rejects(definitions.create(actor, { name: 'x', description: 'y', source: 'manual', unit: 'count', direction: 'higher_is_better', accumulates: true, jobRole: 'sde', owners: [{ owner: String(new mongoose.Types.ObjectId()) }] }, NOW), /not both/);

  const def = await manualDef(actor, { jobRole: null });                 // no assignees yet, so no results yet
  await definitions.update(actor, def._id, { unit: 'hours', frequency: 'weekly', jobRole: 'sde' }, NOW); // allowed: nothing recorded
  assert.deepEqual((({ unit, frequency, jobRole }) => [unit, frequency, jobRole])(await KpiDefinition.findById(def._id)), ['hours', 'weekly', 'sde']);
  await definitions.update(actor, def._id, { unit: 'count', frequency: 'monthly', jobRole: null }, NOW);

  const u = await mkUser('u@x.com');
  await assignmentsSvc.addIndividual(actor, def, u._id, 10, NOW);       // creates the first result
  const refuse = (patch) => assert.rejects(definitions.update(actor, def._id, patch, NOW), (e) => e.statusCode === 400 && e.message === 'This KPI already has results. Archive it and create a new one to change how it is measured.');
  await refuse({ unit: 'percent' });
  await refuse({ direction: 'lower_is_better' });
  await refuse({ accumulates: false });
  await refuse({ frequency: 'weekly' });
  await refuse({ source: 'auto', metricKey: 'cards_completed' });
  await assert.rejects(definitions.update(actor, def._id, { jobRole: 'sde' }, NOW), /already has results/);
  await definitions.update(actor, def._id, { unit: 'count', frequency: 'monthly', direction: 'higher_is_better' }, NOW); // unchanged values are fine

  // still editable: name, description, default target (new assignments only) and tolerance (open results only)
  await definitions.update(actor, def._id, { name: 'Renamed', description: 'New why', defaultTarget: 99, tolerancePct: 25 }, NOW);
  const a = await assignmentOf(u, def);
  assert.equal(a.target, 10);                                            // the existing assignment keeps its own target
  assert.equal((await resultOf(a)).tolerancePct, 25);                    // the open result follows the tolerance
  assert.equal((await KpiDefinition.findById(def._id)).defaultTarget, 99);

  // an auto KPI ignores client-supplied unit/direction on edit instead of treating them as a change
  const autoWithResults = await autoDef(actor, { jobRole: null });
  await assignmentsSvc.addIndividual(actor, autoWithResults, u._id, 3, NOW);
  await definitions.update(actor, autoWithResults._id, { name: 'Still fine', unit: 'currency', direction: 'lower_is_better' }, NOW);
  assert.equal((await KpiDefinition.findById(autoWithResults._id)).unit, 'count');
});

test('archive ends every assignment but keeps results; unarchive restores the role assignments', async () => {
  const actor = await boss();
  const u = await poster();
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  assert.equal(await KpiAssignment.countDocuments({ definition: def._id, isActive: true }), 1);
  await definitions.archive(actor, def._id, NOW);
  assert.equal(await KpiAssignment.countDocuments({ definition: def._id, isActive: true }), 0);
  assert.equal(await KpiPeriodResult.countDocuments({ definition: def._id }), 1);
  await assert.rejects(definitions.archive(actor, def._id), (e) => e.statusCode === 409);
  await assert.rejects(definitions.update(actor, def._id, { name: 'x' }), /archived/);
  assert.equal((await definitions.list({ archived: false })).length, 0);
  assert.equal((await definitions.list({ archived: true }))[0].hasResults, true);
  const back = await definitions.unarchive(actor, def._id, NOW);
  assert.equal(back.restored, 1);
  assert.equal(await KpiAssignment.countDocuments({ definition: def._id, isActive: true }), 1);
  assert.equal((await AuditLog.find({ entity: 'kpi', description: /Archived|Unarchived/ })).length, 2);
});

test('delete removes the KPI with its assignments and results, leaves other KPIs alone, and is audit-logged', async () => {
  const actor = await boss();
  const u = await poster();
  const doomed = await manualDef(actor);
  const keeper = await manualDef(actor, { name: 'Engagement', unit: 'percent', accumulates: false, defaultTarget: 4 });
  await assignmentsSvc.syncUser(u, { now: NOW });
  await results.addEntry(u, (await assignmentOf(u, doomed))._id, { value: 5 }, NOW);
  await results.closeDuePeriods(NOV);                                     // a closed result as well as an open one
  await results.ensureCurrentPeriods(NOV);
  assert.equal(await KpiPeriodResult.countDocuments({ definition: doomed._id }), 2);
  const listed = (await definitions.list({ archived: false })).find((d) => String(d._id) === String(doomed._id));
  assert.equal(listed.resultCount, 2);

  const out = await definitions.remove(actor, doomed._id);
  assert.deepEqual([out.assignments, out.results], [1, 2]);
  assert.equal(await KpiDefinition.countDocuments({ _id: doomed._id }), 0);
  assert.equal(await KpiAssignment.countDocuments({ definition: doomed._id }), 0);
  assert.equal(await KpiPeriodResult.countDocuments({ definition: doomed._id }), 0);
  assert.equal(await KpiAssignment.countDocuments({ definition: keeper._id }), 1);   // another KPI of the same person is untouched
  assert.equal(await KpiPeriodResult.countDocuments({ definition: keeper._id }), 2);
  const log = await AuditLog.findOne({ entity: 'kpi', action: 'delete' });
  assert.match(log.description, /Deleted KPI "Posts published" \(1 assignments and 2 period results removed\)/);
  assert.equal(log.changes.before.name, 'Posts published');

  await assert.rejects(definitions.remove(actor, doomed._id), (e) => e.statusCode === 404);   // already gone
});

test('an archived KPI can be deleted too', async () => {
  const actor = await boss();
  const u = await poster();
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  await definitions.archive(actor, def._id, NOW);
  await definitions.remove(actor, def._id);
  assert.deepEqual([await KpiDefinition.countDocuments(), await KpiAssignment.countDocuments(), await KpiPeriodResult.countDocuments()], [0, 0, 0]);
});

test('individual assignments: per-person targets, 409 on a duplicate, refused for inactive people', async () => {
  const actor = await boss();
  const def = await manualDef(actor, { jobRole: null, defaultTarget: 7 });
  const u1 = await mkUser('u1@x.com');
  const u2 = await mkUser('u2@x.com');
  const gone = await mkUser('gone@x.com', { isActive: false });
  const created = await definitions.create(actor, { name: 'Pair', description: 'y', source: 'manual', unit: 'number', direction: 'lower_is_better', accumulates: false, owners: [{ owner: String(u1._id), target: 3 }, { owner: String(u2._id) }, { owner: String(gone._id) }] }, NOW);
  assert.equal(created.failed.length, 1);                                // the inactive person was refused, the rest went through
  assert.equal((await assignmentOf(u1, created.definition)).target, 3);
  assert.equal((await assignmentOf(u2, created.definition)).target, null);
  await assignmentsSvc.addIndividual(actor, def, u1._id, undefined, NOW);
  assert.equal((await assignmentOf(u1, def)).target, 7);                 // falls back to the default target
  await assert.rejects(assignmentsSvc.addIndividual(actor, def, u1._id, 1, NOW), (e) => e.statusCode === 409);
  await assert.rejects(assignmentsSvc.addIndividual(actor, def, gone._id, 1, NOW), /not an active team member/);
  await assert.rejects(assignmentsSvc.addIndividual(actor, def, u2._id, 'lots', NOW), /must be a number/);
});

// ---- targets and snapshots ----------------------------------------------------------------------------------------------
test('a target change updates only the open period; closed periods keep the target that applied; the change is audit-logged', async () => {
  const actor = await boss();
  const u = await poster();
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  const a = await assignmentOf(u, def);
  assert.equal((await resultOf(a)).target, 20);

  await assignmentsSvc.setTarget(actor, a._id, 40);
  assert.equal((await resultOf(a)).target, 40);                           // open result follows
  await results.addEntry(u, a._id, { value: 15 }, NOW);
  await results.closeDuePeriods(NOV);
  const closed = await resultOf(a);
  assert.deepEqual([closed.state, closed.target], ['closed', 40]);

  await assignmentsSvc.setTarget(actor, a._id, 30);
  assert.equal((await resultOf(a)).target, 40);                           // frozen snapshot is untouched
  await results.ensureCurrentPeriods(NOV);
  const nov = await KpiPeriodResult.findOne({ assignment: a._id, periodStart: periods.getPeriod('monthly', NOV).start });
  assert.equal(nov.target, 30);                                           // the next period starts from the new target
  const log = await AuditLog.find({ entity: 'kpi', description: /Changed the target/ }).sort({ createdAt: 1 });
  assert.deepEqual(log.map((l) => [l.changes.before.target, l.changes.after.target]), [[20, 40], [40, 30]]);
  await assert.rejects(assignmentsSvc.setTarget(actor, a._id, NaN), /must be a number/);
});

test('ending an assignment is a soft end; ending twice is a 409', async () => {
  const actor = await boss();
  const u = await poster();
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  const a = await assignmentOf(u, def);
  await assignmentsSvc.endAssignment(actor, a._id, NOW);
  assert.equal(await KpiAssignment.countDocuments({ _id: a._id, isActive: false }), 1);
  assert.equal(await KpiPeriodResult.countDocuments({ assignment: a._id }), 1); // history kept
  await assert.rejects(assignmentsSvc.endAssignment(actor, a._id), (e) => e.statusCode === 409);
  await assert.rejects(assignmentsSvc.endAssignment(actor, new mongoose.Types.ObjectId()), (e) => e.statusCode === 404);
});

// ---- manual entries -----------------------------------------------------------------------------------------------------
test('manual entries: owner on the open period; late window of 7 days; managers any time; strangers 403; auto KPIs refused', async () => {
  const actor = await boss();
  const u = await poster();
  const stranger = await mkUser('stranger@x.com');
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  const a = await assignmentOf(u, def);

  const open = await results.addEntry(u, a._id, { value: 8, note: 'Week 1' }, NOW);
  assert.equal(open.actual, 8);
  assert.equal(open.canEdit, true);
  assert.equal(open.lastUpdatedBy.firstName, 'Una');
  assert.equal((await resultOf(a)).entries[0].late, false);

  // the previous period is open for 7 days after it ends (to 7 Nov, IST)
  const nov3 = new Date('2026-11-03T06:30:00Z');
  const late = await results.addEntry(u, a._id, { value: 19, periodStart: OCT_START.toISOString() }, nov3);
  assert.equal(late.actual, 19);
  assert.equal((await resultOf(a)).entries.at(-1).late, true);
  assert.equal(late.state, 'closed');
  assert.equal(late.status, 'partial');                                   // 19 of 20, inside the 10% band

  const nov9 = new Date('2026-11-09T06:30:00Z');
  await assert.rejects(results.addEntry(u, a._id, { value: 20, periodStart: OCT_START.toISOString() }, nov9), (e) => e.statusCode === 403 && /closed/.test(e.message));
  const fixed = await results.addEntry(actor, a._id, { value: 21, periodStart: OCT_START.toISOString(), note: 'Corrected' }, nov9); // a manager can
  assert.equal(fixed.actual, 21);
  assert.equal(fixed.status, 'achieved');

  await assert.rejects(results.addEntry(stranger, a._id, { value: 1 }, NOW), (e) => e.statusCode === 403);
  await assert.rejects(results.addEntry(u, a._id, { value: 1, periodStart: '2027-03-01T00:00:00Z' }, NOW), /hasn't started/);
  await assert.rejects(results.addEntry(actor, a._id, { value: 1, periodStart: '2026-05-01T00:00:00Z' }, NOW), /not assigned/);

  const auto = await autoDef(actor);
  const d = await designer();
  await assignmentsSvc.syncUser(d, { now: NOW });
  await assert.rejects(results.addEntry(d, (await assignmentOf(d, auto))._id, { value: 3 }, NOW), (e) => e.statusCode === 400 && /calculated automatically/.test(e.message));

  // the manager's correction for someone else is audit-logged, the owner's own entries are not
  const logs = await AuditLog.find({ entity: 'kpi', description: /on behalf of the owner/ });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].changes.after.value, 21);
});

test('manual entries: counts must be whole and non-negative, numbers finite, notes short; history is append-only (latest wins)', async () => {
  const actor = await boss();
  const u = await poster();
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  const a = await assignmentOf(u, def);
  await assert.rejects(results.addEntry(u, a._id, { value: 2.5 }, NOW), /whole number/);
  await assert.rejects(results.addEntry(u, a._id, { value: -1 }, NOW), /whole number/);
  await assert.rejects(results.addEntry(u, a._id, { value: Infinity }, NOW), /valid number/);
  await assert.rejects(results.addEntry(u, a._id, { value: NaN }, NOW), /valid number/);
  await assert.rejects(results.addEntry(u, a._id, { value: '5' }, NOW), /valid number/);
  await assert.rejects(results.addEntry(u, a._id, { value: 5, note: 'x'.repeat(301) }, NOW), /300 characters/);
  assert.equal((await resultOf(a)).entries.length, 0);                    // nothing was recorded by the refused attempts

  for (const v of [10, 12, 15]) await results.addEntry(u, a._id, { value: v, note: `<b>${v}</b>` }, NOW);
  const r = await resultOf(a);
  assert.deepEqual(r.entries.map((e) => e.value), [10, 12, 15]);          // all three kept
  assert.equal(r.actual, 15);
  assert.equal(r.entries[0].note, '<b>10</b>');                           // stored as plain text; the UI renders it as text

  const money = await manualDef(actor, { name: 'CPL', unit: 'currency', direction: 'lower_is_better', accumulates: false, defaultTarget: 350 });
  await assignmentsSvc.syncUser(u, { now: NOW });
  const m = await assignmentOf(u, money);
  assert.equal((await results.addEntry(u, m._id, { value: 412.5 }, NOW)).actual, 412.5);   // currency may be fractional
  assert.equal((await results.addEntry(u, m._id, { value: -3 }, NOW)).actual, -3);         // and, for non-counts, any finite number
});

// ---- closing periods ----------------------------------------------------------------------------------------------------
test('closeDuePeriods freezes the auto value, stores status and explanation, is idempotent, and later data does not change it', async () => {
  const actor = await boss();
  const d = await designer();
  const def = await autoDef(actor, { defaultTarget: 3 });
  await assignmentsSvc.syncUser(d, { now: NOW });
  const a = await assignmentOf(d, def);
  await mkCompletion([d], new Date('2026-10-05T10:00:00Z'));
  await mkCompletion([d], new Date('2026-10-20T10:00:00Z'));
  await mkCompletion([d], new Date('2026-11-02T10:00:00Z'));              // belongs to November

  assert.equal((await results.closeDuePeriods(new Date('2026-10-20T00:00:00Z'))).closed, 0); // nothing has ended yet
  assert.equal((await results.closeDuePeriods(NOV)).closed, 1);
  const r = await resultOf(a);
  assert.deepEqual([r.state, r.actual, r.status], ['closed', 2, 'missed']);
  assert.ok(r.closedAt && r.explanation.startsWith('2 against a target of at least 3.'));

  assert.equal((await results.closeDuePeriods(NOV)).closed, 0);    // second run changes nothing
  await mkCompletion([d], new Date('2026-10-25T10:00:00Z'));              // a late, back-dated completion
  await results.closeDuePeriods(new Date('2026-11-05T00:00:00Z'));
  assert.equal((await resultOf(a)).actual, 2);                            // a closed period is never recomputed
  const [row] = (await results.listForOwners({ ownerIds: [d._id], frequency: 'monthly', date: OCT_START, now: NOV, viewer: d })).rows;
  assert.deepEqual([row.state, row.actual, row.status], ['closed', 2, 'missed']);
});

test('closing: a manual result with no entries closes as not_reported; the latest entry settles the rest', async () => {
  const actor = await boss();
  const p1 = await poster('p1@x.com');
  const p2 = await poster('p2@x.com');
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(p1, { now: NOW });
  await assignmentsSvc.syncUser(p2, { now: NOW });
  await results.addEntry(p2, (await assignmentOf(p2, def))._id, { value: 22 }, NOW);
  await results.closeDuePeriods(NOV);
  assert.deepEqual((({ state, actual, status }) => [state, actual, status])(await resultOf(await assignmentOf(p1, def))), ['closed', null, 'not_reported']);
  assert.deepEqual((({ state, actual, status }) => [state, actual, status])(await resultOf(await assignmentOf(p2, def))), ['closed', 22, 'achieved']);
});

test('ensureCurrentPeriods creates the new period for active owners only, and a second run creates nothing', async () => {
  const actor = await boss();
  const u = await poster('u@x.com');
  const off = await poster('off@x.com');
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  await assignmentsSvc.syncUser(off, { now: NOW });
  await User.updateOne({ _id: off._id }, { isActive: false });            // deactivated without the hook having run yet
  await results.closeDuePeriods(NOV);
  assert.deepEqual(await results.ensureCurrentPeriods(NOV), { created: 1 });
  assert.deepEqual(await results.ensureCurrentPeriods(NOV), { created: 0 });
  const nov = periods.getPeriod('monthly', NOV);
  assert.equal(await KpiPeriodResult.countDocuments({ periodStart: nov.start }), 1);
  const created = await KpiPeriodResult.findOne({ periodStart: nov.start });
  assert.equal(String(created.owner), String(u._id));
  assert.equal(created.effectiveStart.getTime(), nov.start.getTime());    // started before the month: not partial
  void def;
});

test('a KPI assigned mid-period is partial: its effective start is the assignment time', async () => {
  const actor = await boss();
  const u = await poster();
  await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  const [row] = (await results.listForOwners({ ownerIds: [u._id], frequency: 'monthly', date: NOW, now: NOW, viewer: u })).rows;
  assert.equal(row.period.partial, true);
  assert.equal(new Date(row.period.effectiveStart).getTime(), NOW.getTime());
  assert.equal(row.period.label, 'October 2026');
});

// ---- one read path --------------------------------------------------------------------------------------------------------
test('resolve is the single read path: /my, /results and the detail page agree on status, value, progress and explanation', async () => {
  const actor = await boss();
  const d = await designer();
  const auto = await autoDef(actor, { defaultTarget: 4 });
  const manual = await manualDef(actor, { name: 'Reels', jobRole: 'graphic_designer', defaultTarget: 10 });
  await assignmentsSvc.syncUser(d, { now: NOW });
  await mkCompletion([d], new Date('2026-10-05T10:00:00Z'));
  await mkCompletion([d], new Date('2026-10-06T10:00:00Z'));
  await results.addEntry(d, (await assignmentOf(d, manual))._id, { value: 6 }, NOW);

  const own = await results.listForOwners({ ownerIds: [d._id], frequency: 'monthly', date: NOW, now: NOW, viewer: d });
  const team = await results.listForOwners({ ownerIds: [d._id], frequency: 'monthly', date: NOW, now: NOW, viewer: actor });
  assert.equal(own.rows.length, 2);
  for (const row of own.rows) {
    const other = team.rows.find((r) => r.id === row.id);
    const detail = (await results.assignmentDetail(actor, row.assignmentId, {}, NOW)).current;
    for (const view of [other, detail]) {
      assert.deepEqual([view.status, view.actual, view.progressPct, view.explanation, view.target], [row.status, row.actual, row.progressPct, row.explanation, row.target]);
    }
  }
  assert.equal(own.rows.find((r) => r.definition.source === 'auto').actual, 2);
  assert.equal(own.rows.find((r) => r.definition.source === 'auto').canEdit, false);
  assert.equal(own.rows.find((r) => r.definition.source === 'manual').canEdit, true);
  void auto;
});

test('assignment detail: history of closed periods + live current, entries (newest first) and source records; owner or viewers only', async () => {
  const actor = await boss();
  const d = await designer();
  const stranger = await mkUser('stranger@x.com');
  const def = await autoDef(actor, { defaultTarget: 2 });
  await assignmentsSvc.syncUser(d, { now: NOW });
  const a = await assignmentOf(d, def);
  const p = await mkProject({ name: 'Acme site' });
  const card = await mkCard(p, [d], { status: 'done', doneAt: new Date('2026-10-05T10:00:00Z'), deadline: new Date('2026-10-06T10:00:00Z'), title: 'Banner' });
  await CardCompletion.record(card, card.doneAt);
  await results.closeDuePeriods(NOV);
  await results.ensureCurrentPeriods(NOV);

  const detail = await results.assignmentDetail(d, a._id, { history: 6 }, NOV);
  assert.deepEqual(detail.history.map((h) => h.period.label), ['November 2026', 'October 2026']);
  assert.equal(detail.current.period.label, 'November 2026');
  const oct = await results.assignmentDetail(d, a._id, { period: '2026-10' }, NOV);
  assert.equal(oct.selected.period.label, 'October 2026');
  assert.equal(oct.sourceRecords.type, 'cards');
  assert.deepEqual(oct.sourceRecords.rows.map((r) => [r.title, r.project, r.onTime]), [['Banner', 'Acme site', true]]);
  assert.match(oct.howCalculated, /marked Done/);
  await assert.rejects(results.assignmentDetail(stranger, a._id, {}, NOV), (e) => e.statusCode === 403);
  await assert.rejects(results.assignmentDetail(d, new mongoose.Types.ObjectId(), {}, NOV), (e) => e.statusCode === 404);
});

test('a deleted user: assignments are ended, results stay readable, and only viewers see "Deleted user"', async () => {
  const actor = await boss();
  const viewer = await mkUser('viewer@x.com', { permissions: ['kpis.view_all'] });
  const u = await poster();
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: NOW });
  const a = await assignmentOf(u, def);
  await results.addEntry(u, a._id, { value: 5 }, NOW);
  await assignmentsSvc.endUserAssignments(u._id, NOW);
  await User.deleteOne({ _id: u._id });
  const detail = await results.assignmentDetail(viewer, a._id, {}, NOW);
  assert.equal(detail.assignment.owner.deleted, true);
  assert.equal(detail.assignment.owner.firstName, 'Deleted');
  assert.equal(detail.history[0].actual, 5);                              // their history is still there
  assert.equal(detail.history[0].owner.lastName, 'user');
  const plain = await mkUser('plain@x.com');
  await assert.rejects(results.assignmentDetail(plain, a._id, {}, NOW), (e) => e.statusCode === 403);
});

test('a team-wide list is a handful of queries, not one per person', async () => {
  const actor = await boss();
  const people = [];
  for (let i = 0; i < 12; i++) people.push(await designer(`d${i}@x.com`));
  await autoDef(actor, { name: 'Done', defaultTarget: 5 });
  await autoDef(actor, { name: 'On time', metricKey: 'cards_on_time_rate', defaultTarget: 80 });
  await autoDef(actor, { name: 'Overdue', metricKey: 'cards_overdue_open', defaultTarget: 0 });
  await manualDef(actor, { name: 'Reels', jobRole: 'graphic_designer' });
  const found = await results.listForOwners({ ownerIds: people.map((p) => p._id), frequency: 'monthly', date: NOW, now: NOW, viewer: actor });
  assert.equal(found.rows.length, 48);
  let queries = 0;
  mongoose.set('debug', () => { queries += 1; });
  try {
    const again = await results.listForOwners({ ownerIds: people.map((p) => p._id), frequency: 'monthly', date: NOW, now: NOW, viewer: actor });
    assert.equal(again.rows.length, 48);
  } finally { mongoose.set('debug', false); }
  assert.ok(queries < 15, `expected fewer than 15 queries for 48 results, saw ${queries}`);
});

// ---- instrumentation of existing flows ----------------------------------------------------------------------------------
const call = async (handler, req) => {
  let status = 200; let body; let err;
  const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await handler(req, res, (e) => { err = e; });
  return { status, body, err };
};

test('cards: Done writes the ledger exactly once (create-as-done and transition), and a repeat does not duplicate', async () => {
  const projects = require('../controllers/projectController');
  const u = await mkUser('pm@x.com', { role: 'superadmin' });
  const p = await mkProject({ projectManager: u._id });

  // created straight as Done
  const created = await call(projects.createCard, { params: { id: String(p._id) }, user: u, body: { title: 'Born done', status: 'done' } });
  assert.equal(created.status, 201);
  assert.equal(await CardCompletion.countDocuments({ card: created.body.data._id }), 1);

  // moved to Done later
  const card = await mkCard(p, [u], { deadline: new Date(Date.now() + 86_400_000) });
  const done = await call(projects.updateCard, { params: { id: String(p._id), cardId: String(card._id) }, user: u, body: { status: 'done' } });
  assert.equal(done.status, 200);
  const rows = await CardCompletion.find({ card: card._id });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].onTime, true);
  assert.deepEqual(rows[0].assignees.map(String), [String(u._id)]);
  assert.equal(rows[0].doneAt.getTime(), (await Card.findById(card._id)).doneAt.getTime());

  // a second attempt is refused (Done cards are immutable) and writes nothing more
  const again = await call(projects.updateCard, { params: { id: String(p._id), cardId: String(card._id) }, user: u, body: { status: 'done' } });
  assert.equal(again.err.statusCode, 400);
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 1);

  // deleting the card (what the 10-day job does) leaves the completion
  await Card.deleteOne({ _id: card._id });
  assert.equal(await CardCompletion.countDocuments({ card: card._id }), 1);
});

test('projects: completing sets actualEndDate, restarting clears it', async () => {
  const projects = require('../controllers/projectController');
  const u = await mkUser('pm@x.com', { role: 'superadmin' });
  const p = await mkProject({ projectManager: u._id });
  assert.equal((await Project.findById(p._id)).actualEndDate, undefined);

  const before = Date.now();
  const done = await call(projects.updateProject, { params: { id: String(p._id) }, user: u, body: { status: 'completed' } });
  assert.equal(done.status, 200);
  const completed = await Project.findById(p._id);
  assert.equal(completed.status, 'completed');
  assert.ok(completed.actualEndDate.getTime() >= before && completed.actualEndDate.getTime() <= Date.now());
  assert.equal(completed.activities.at(-1).metadata.newStatus, 'completed'); // the existing activity log still works

  const restarted = await call(projects.updateProject, { params: { id: String(p._id) }, user: u, body: { status: 'in_progress' } });
  assert.equal(restarted.status, 200);
  assert.equal((await Project.findById(p._id)).actualEndDate, null);
});

test('backfill: creates ledger rows for existing Done cards and end dates for completed projects; safe to run twice', async () => {
  const { run } = require('../scripts/backfill-kpi-sources');
  const u = await mkUser('u@x.com');
  const p = await mkProject({ projectManager: u._id, status: 'completed' });
  // raw write: Mongoose would stamp its own createdAt on the activity
  await Project.collection.updateOne({ _id: p._id }, { $push: { activities: { type: 'status_change', description: 'x', metadata: { previousStatus: 'review', newStatus: 'completed' }, createdAt: new Date('2026-09-09T10:00:00Z') } } });
  const noActivity = await mkProject({ status: 'completed' });
  const withDate = await mkProject({ status: 'completed', actualEndDate: new Date('2026-08-01') });
  await mkCard(p, [u], { status: 'done', doneAt: new Date('2026-10-10T10:00:00Z'), deadline: new Date('2026-10-09T10:00:00Z') });
  await mkCard(p, [u], { status: 'done', doneAt: new Date('2026-10-11T10:00:00Z') });
  await mkCard(p, [u], { status: 'todo' });

  const first = await run();
  assert.deepEqual(first.cards, { scanned: 2, created: 2 });
  assert.deepEqual(first.projects, { scanned: 2, updated: 2 });
  assert.equal((await Project.findById(p._id)).actualEndDate.toISOString(), '2026-09-09T10:00:00.000Z'); // from the status-change activity
  assert.ok((await Project.findById(noActivity._id)).actualEndDate);                                      // falls back to updatedAt
  assert.equal((await Project.findById(withDate._id)).actualEndDate.toISOString(), '2026-08-01T00:00:00.000Z'); // never overwritten
  assert.deepEqual((await CardCompletion.find().sort({ doneAt: 1 })).map((c) => c.onTime), [false, null]);

  const second = await run();
  assert.deepEqual(second.cards, { scanned: 2, created: 0 });
  assert.deepEqual(second.projects, { scanned: 0, updated: 0 });
  assert.equal(await CardCompletion.countDocuments(), 2);
});

// ---- user lifecycle hooks -------------------------------------------------------------------------------------------------
test('user hooks: create/update/deactivate/delete keep role KPIs in step with jobRole and active state', async () => {
  const users = require('../controllers/userController');
  const admin = require('../controllers/adminController');
  const actor = await boss();
  const def = await autoDef(actor);
  const owned = async (id) => KpiAssignment.countDocuments({ owner: id, isActive: true });

  const created = await call(users.createUser, { user: actor, body: { firstName: 'New', lastName: 'Hire', email: 'hire@x.com', password: 'secret12', role: 'fte', jobRole: 'graphic_designer' } });
  assert.equal(created.status, 201);
  const id = created.body.data._id;
  assert.equal(await owned(id), 1);                                       // got the designer KPI straight away

  await call(users.updateUser, { params: { id }, user: actor, body: { jobRole: 'sde' } });
  assert.equal(await owned(id), 0);                                       // no SDE KPIs defined: the designer one ended
  await call(users.updateUser, { params: { id }, user: actor, body: { jobRole: 'graphic_designer' } });
  assert.equal(await owned(id), 1);
  await call(users.updateUser, { params: { id }, user: actor, body: { jobRole: '' } });
  assert.equal((await User.findById(id)).jobRole, null);                  // '' is stored as null
  assert.equal(await owned(id), 0);
  await call(users.updateUser, { params: { id }, user: actor, body: { jobRole: 'graphic_designer', phone: '1' } });
  assert.equal(await owned(id), 1);
  await call(users.updateUser, { params: { id }, user: actor, body: { phone: '2' } });  // unrelated edit: nothing changes
  assert.equal(await owned(id), 1);

  await call(admin.updateUserStatus, { params: { id }, user: actor, body: { isActive: false } });
  assert.equal(await owned(id), 0);
  await call(admin.updateUserStatus, { params: { id }, user: actor, body: { isActive: true } });
  assert.equal(await owned(id), 1);

  const a = await KpiAssignment.findOne({ owner: id, definition: def._id, isActive: true });
  await results.ensureResult(a, def, NOW);
  const removed = await call(users.deleteUser, { params: { id }, user: actor });
  assert.equal(removed.status, 200);
  assert.equal(await User.countDocuments({ _id: id }), 0);
  assert.equal(await owned(id), 0);                                       // assignments ended before the hard delete
  assert.ok(await KpiPeriodResult.countDocuments({ owner: id }) >= 1);    // results survive
});

test('a sync failure never fails the user request', async () => {
  const users = require('../controllers/userController');
  const actor = await boss();
  const original = KpiAssignment.find;
  KpiAssignment.find = () => { throw new Error('boom'); };
  const log = console.error; console.error = () => {};
  try {
    const r = await call(users.createUser, { user: actor, body: { firstName: 'A', lastName: 'B', email: 'ab@x.com', password: 'secret12', role: 'fte', jobRole: 'sde' } });
    assert.equal(r.status, 201);
  } finally { KpiAssignment.find = original; console.error = log; }
});

// ---- HTTP: permissions --------------------------------------------------------------------------------------------------------
async function withApp(fn) {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/kpis', require('../routes/kpis'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api/kpis`;
  const tokenFor = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
  const call2 = (method, url, token, body) => fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  try { await fn({ call: call2, tokenFor }); } finally { srv.close(); }
}

test('permissions over HTTP: own KPIs for everyone, view_all for the Team view, manage for the library; superadmin passes', async () => {
  const actor = await boss();
  const plain = await mkUser('plain@x.com', { permissions: [] });
  const viewer = await mkUser('viewer@x.com', { permissions: ['kpis.view_all'] });
  const manager = await mkUser('manager@x.com', { role: 'admin', permissions: ['kpis.manage'] });
  const worker = await poster('worker@x.com');
  const off = await poster('off@x.com', { isActive: false });
  const def = await manualDef(actor);
  await assignmentsSvc.syncUser(worker, { now: new Date() });
  const a = await KpiAssignment.findOne({ owner: worker._id, definition: def._id });

  await withApp(async ({ call: api, tokenFor }) => {
    const t = { plain: tokenFor(plain), viewer: tokenFor(viewer), manager: tokenFor(manager), boss: tokenFor(actor), worker: tokenFor(worker) };
    assert.equal((await api('GET', '/my')).status, 401);
    assert.equal((await api('GET', '/my', t.plain)).status, 200);
    assert.equal((await api('GET', '/meta', t.plain)).status, 200);

    assert.equal((await api('GET', '/results?frequency=monthly', t.plain)).status, 403);
    assert.equal((await api('GET', `/results?frequency=monthly&owner=${plain._id}`, t.plain)).status, 200); // asking for yourself is fine
    const seen = await api('GET', '/results?frequency=monthly', t.viewer);
    assert.equal(seen.status, 200);
    const body = await seen.json();
    assert.equal(body.data.rows.length, 1);                                // the worker's KPI
    assert.ok(body.data.rows.every((r) => String(r.owner._id) !== String(off._id))); // deactivated people are not listed
    assert.equal(body.data.summary.active, 1);
    assert.equal((await api('GET', '/results?frequency=monthly', t.manager)).status, 200);                  // manage implies view
    assert.equal((await api('GET', '/results?frequency=monthly', t.boss)).status, 200);
    assert.equal((await api('GET', '/results?frequency=weekly&status=attention', t.viewer)).status, 200);
    assert.equal((await api('GET', '/results?frequency=yearly', t.viewer)).status, 400);

    assert.equal((await api('GET', '/definitions', t.plain)).status, 403);
    assert.equal((await api('GET', '/definitions', t.viewer)).status, 403);                                 // view_all is not manage
    assert.equal((await api('GET', '/definitions', t.manager)).status, 200);
    assert.equal((await api('GET', '/definitions', t.boss)).status, 200);
    const payload = { name: 'New KPI', description: 'Why it matters', source: 'manual', unit: 'count', direction: 'higher_is_better', accumulates: true, defaultTarget: 5 };
    assert.equal((await api('POST', '/definitions', t.viewer, payload)).status, 403);
    assert.equal((await api('POST', '/definitions', t.manager, payload)).status, 201);
    assert.equal((await api('POST', '/definitions', t.manager, { ...payload, name: '' })).status, 400);
    assert.equal((await api('POST', '/definitions', t.manager, { ...payload, unit: 'furlongs' })).status, 400);
    assert.equal((await api('PUT', `/assignments/${a._id}`, t.worker, { target: 1 })).status, 403);         // owners can't change their own target
    assert.equal((await api('PUT', `/assignments/${a._id}`, t.manager, { target: 30 })).status, 200);
    assert.equal((await api('DELETE', `/assignments/${a._id}`, t.worker)).status, 403);
    assert.equal((await api('GET', '/definitions/not-an-id/assignments', t.manager)).status, 404);

    // detail + entries: owner yes, outsider no, view_all yes (read only)
    assert.equal((await api('GET', `/assignments/${a._id}`, t.worker)).status, 200);
    assert.equal((await api('GET', `/assignments/${a._id}`, t.plain)).status, 403);
    assert.equal((await api('GET', `/assignments/${a._id}`, t.viewer)).status, 200);
    assert.equal((await api('POST', `/assignments/${a._id}/entries`, t.worker, { value: 3, note: 'hi' })).status, 201);
    assert.equal((await api('POST', `/assignments/${a._id}/entries`, t.viewer, { value: 4 })).status, 403);
    assert.equal((await api('POST', `/assignments/${a._id}/entries`, t.worker, { value: 'abc' })).status, 400);
    assert.equal((await api('POST', `/assignments/${a._id}/entries`, t.worker, { value: 2.5 })).status, 400);
    assert.equal((await api('GET', '/assignments/not-an-id', t.worker)).status, 404);

    // the same number comes back from every screen
    const my = (await (await api('GET', '/my?frequency=monthly', t.worker)).json()).data;
    assert.equal(my.rows[0].actual, 3);
    assert.equal(my.counts.onTrack + my.counts.atRisk + my.counts.offTrack + my.counts.other, 1);
    assert.equal(my.progress.isCurrent, true);
    assert.equal(my.hasJobRole, true);
  });
});

test('DELETE /definitions/:id needs kpis.manage and answers 404 for unknown ids', async () => {
  const actor = await boss();
  const viewer = await mkUser('viewer@x.com', { permissions: ['kpis.view_all'] });
  const manager = await mkUser('manager@x.com', { role: 'admin', permissions: ['kpis.manage'] });
  const def = await manualDef(actor);
  await withApp(async ({ call: api, tokenFor }) => {
    assert.equal((await api('DELETE', `/definitions/${def._id}`)).status, 401);
    assert.equal((await api('DELETE', `/definitions/${def._id}`, tokenFor(viewer))).status, 403);
    assert.equal(await KpiDefinition.countDocuments({ _id: def._id }), 1);            // nothing happened
    assert.equal((await api('DELETE', '/definitions/not-an-id', tokenFor(manager))).status, 404);
    const ok = await api('DELETE', `/definitions/${def._id}`, tokenFor(manager));
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).data.id, String(def._id));
    assert.equal(await KpiDefinition.countDocuments({ _id: def._id }), 0);
  });
});

test('the cron endpoint is secret-guarded and idempotent', async () => {
  const express = require('express');
  const actor = await boss();
  const u = await poster();
  await manualDef(actor);
  await assignmentsSvc.syncUser(u, { now: new Date() });
  const app = express();
  app.use('/api/cron', require('../routes/cron'));
  const srv = http.createServer(app).listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/api/cron/kpis`;
  const saved = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await fetch(url)).status, 503);
    process.env.CRON_SECRET = 'a-long-enough-secret-value';
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { authorization: 'Bearer wrong-secret-wrong-secret' } })).status, 401);
    const ok = await fetch(url, { headers: { authorization: 'Bearer a-long-enough-secret-value' } });
    assert.equal(ok.status, 200);
    const first = await ok.json();
    assert.equal(first.success, true);
    const second = await (await fetch(url, { headers: { authorization: 'Bearer a-long-enough-secret-value' } })).json();
    assert.deepEqual([second.created, second.closed], [0, 0]);            // nothing left to do the second time
  } finally {
    srv.close();
    if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
  }
});

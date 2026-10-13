// Projects -> Boards migration. Dry run by default; --apply writes; --rollback undoes a migration made before go-live.
//
//   npm run migrate:projects-to-boards                         dry run: prints the report, writes nothing
//   npm run migrate:projects-to-boards -- --apply              migrate (take a mongodump first!)
//   npm run migrate:projects-to-boards -- --apply --allow-retired-kpis
//   npm run migrate:projects-to-boards -- --rollback           undo (refuses once new board data exists)
//   npm run migrate:projects-to-boards -- --rollback --force-rollback-discarding-new-data
//
// Idempotent: projects that already have a board and cards that already have a board are skipped.
// It never modifies or deletes anything in the `projects` collection, and never unsets Card.project / status / fileLink.
require('dotenv').config();
const mongoose = require('mongoose');

require('../models');
const Project = require('../models/Project'); // LEGACY: migration only
const Board = require('../models/Board');
const BoardList = require('../models/BoardList');
const Card = require('../models/Card');
const CardComment = require('../models/CardComment');
const CardActivity = require('../models/CardActivity');
const CardCompletion = require('../models/CardCompletion');
const Meeting = require('../models/Meeting');
const User = require('../models/User');
const Role = require('../models/Role');
const KpiDefinition = require('../models/KpiDefinition');
const { BOARD_COLORS } = require('../models/Board');
const { STEP } = require('../services/boards/positions');

const RETIRED_METRICS = ['projects_completed_as_pm', 'pm_projects_avg_health'];
const PERM_SUFFIXES = ['view', 'create', 'edit', 'delete'];
const ORPHAN_BOARD_NAME = 'Migrated – unassigned cards';
const CLOSED_STATUSES = ['completed', 'cancelled'];

const key = (id) => String(id);
const colorFor = (id) => BOARD_COLORS[parseInt(key(id).slice(-4), 16) % BOARD_COLORS.length];
const defaultLists = () => [
  { name: 'To Do', position: STEP, legacyStatus: 'todo' },
  { name: 'In Progress', position: STEP * 2, requireDueDate: true, legacyStatus: 'in_progress' },
  { name: 'Done', position: STEP * 3, completesCards: true, legacyStatus: 'done' }
];

const parseArgs = (argv) => ({
  apply: argv.includes('--apply'),
  rollback: argv.includes('--rollback'),
  allowRetiredKpis: argv.includes('--allow-retired-kpis'),
  forceRollback: argv.includes('--force-rollback-discarding-new-data')
});

// ---------------------------------------------------------------------------------------------------------------------
async function preflight(report) {
  const [projects, cards] = await Promise.all([Project.find().lean(), Card.find().select('project status board').lean()]);
  const projectIds = new Set(projects.map((p) => key(p._id)));
  const byStatus = {};
  projects.forEach((p) => { byStatus[p.status] = (byStatus[p.status] || 0) + 1; });
  const cardsByStatus = {};
  cards.forEach((c) => { cardsByStatus[c.status || 'none'] = (cardsByStatus[c.status || 'none'] || 0) + 1; });

  const names = {};
  projects.forEach((p) => { names[p.name] = (names[p.name] || 0) + 1; });

  report.preflight = {
    projects: projects.length,
    projectsByStatus: byStatus,
    inactiveProjects: projects.filter((p) => p.isActive === false).length,
    cards: cards.length,
    cardsByStatus,
    orphanCards: cards.filter((c) => c.project && !projectIds.has(key(c.project)) && !c.board).length,
    cardsOnInactiveProjects: cards.filter((c) => c.project && projects.find((p) => key(p._id) === key(c.project) && p.isActive === false)).length,
    projectsWithTimeEntries: projects.filter((p) => (p.timeEntries || []).length).length,
    projectsWithBudgetBreakdown: projects.filter((p) => p.budget && (p.budget.breakdown || []).length).length,
    projectsWithDocuments: projects.filter((p) => (p.documents || []).length).length,
    duplicateProjectNames: Object.entries(names).filter(([, n]) => n > 1).map(([name]) => name),
    meetingsWithProject: await Meeting.countDocuments({ project: { $ne: null } }),
    usersWithProjectPermissions: await User.countDocuments({ permissions: /^projects\./ }),
    rolesWithProjectPermissions: await Role.countDocuments({ permissions: /^projects\./ }),
    completionRowsWithoutBoard: await CardCompletion.countDocuments({ $or: [{ board: null }, { board: { $exists: false } }] }),
    retiredKpis: (await KpiDefinition.find({ metricKey: { $in: RETIRED_METRICS }, isArchived: { $ne: true } }).select('name metricKey').lean())
      .map((d) => ({ id: key(d._id), name: d.name, metricKey: d.metricKey }))
  };
  return { projects, cards };
}

// ---------------------------------------------------------------------------------------------------------------------
async function run(opts = {}) {
  const { apply = false, allowRetiredKpis = false } = opts;
  const report = { mode: apply ? 'apply' : 'dry-run', anomalies: [], steps: {}, blocked: null };
  const anomaly = (msg) => report.anomalies.push(msg);

  const { projects } = await preflight(report);

  if (apply && report.preflight.retiredKpis.length && !allowRetiredKpis) {
    report.blocked = `Refusing to apply: ${report.preflight.retiredKpis.length} active KPI(s) use a retired metric (${report.preflight.retiredKpis.map((k) => k.name).join(', ')}). Archive them first, or pass --allow-retired-kpis.`;
    return report;
  }

  const fallbackAdmin = await User.findOne({ role: 'superadmin', isActive: true }).sort({ createdAt: 1 }).select('_id').lean()
    || await User.findOne({ role: 'admin', isActive: true }).sort({ createdAt: 1 }).select('_id').lean()
    || await User.findOne().select('_id').lean();
  if (!fallbackAdmin && projects.length) {
    report.blocked = 'No users exist to own the migrated boards.';
    return report;
  }

  const existingUserIds = new Set((await User.find().select('_id').lean()).map((u) => key(u._id)));
  const alreadyMigrated = new Map((await Board.find({ legacyProject: { $ne: null } }).select('legacyProject').lean()).map((b) => [key(b.legacyProject), b]));

  // ---- 1 + 2: boards and lists ------------------------------------------------------------------------------------
  const boardForProject = new Map(); // projectId -> { boardId, lists: { todo, in_progress, done }, members:Set }
  const stats = { boardsCreated: 0, boardsSkipped: 0, listsCreated: 0, membersDropped: 0, archivedBoards: 0 };

  for (const p of projects) {
    if (alreadyMigrated.has(key(p._id))) {
      stats.boardsSkipped += 1;
      const b = await Board.findById(alreadyMigrated.get(key(p._id))._id).select('members.user').lean();
      const lists = await BoardList.find({ board: b._id }).sort({ position: 1 }).lean();
      boardForProject.set(key(p._id), { boardId: b._id, lists: { todo: lists[0]._id, in_progress: lists[1]._id, done: lists[2]._id }, members: new Set(b.members.map((m) => key(m.user))), existing: true });
      continue;
    }

    const pm = p.projectManager && existingUserIds.has(key(p.projectManager)) ? key(p.projectManager) : null;
    if (p.projectManager && !pm) anomaly(`Project "${p.name}": project manager no longer exists; ${key(fallbackAdmin._id)} used as board admin`);
    const adminId = pm || key(fallbackAdmin._id);
    const members = [{ user: adminId, role: 'admin' }];
    const seen = new Set([adminId]);
    for (const t of p.team || []) {
      const uid = t.user && key(t.user);
      if (t.isActive === false) continue;
      if (!uid || !existingUserIds.has(uid)) { stats.membersDropped += 1; anomaly(`Project "${p.name}": team member ${uid} no longer exists and was dropped`); continue; }
      if (seen.has(uid)) continue;
      seen.add(uid);
      members.push({ user: uid, role: 'member' });
    }

    const closed = CLOSED_STATUSES.includes(p.status) || p.isActive === false;
    let description = p.description || '';
    if (p.notes) description += `${description ? '\n\n' : ''}Notes (from project)\n${p.notes}`;
    if (description.length > 2000) { description = description.slice(0, 2000); anomaly(`Project "${p.name}": description truncated to 2000 characters`); }

    const doc = {
      name: String(p.name || 'Untitled').slice(0, 120),
      description,
      client: p.client || null,
      color: colorFor(p._id),
      members: members.map((m) => ({ ...m, addedAt: new Date(), addedBy: adminId })),
      createdBy: adminId,
      archivedAt: closed ? (p.actualEndDate || p.updatedAt || new Date()) : null,
      archivedBy: closed ? adminId : null,
      legacyProject: p._id,
      legacy: { code: p.code, status: p.status, priority: p.priority, startDate: p.startDate, actualEndDate: p.actualEndDate, notes: p.notes, tags: p.tags, isActive: p.isActive }
    };

    stats.boardsCreated += 1;
    stats.listsCreated += 3;
    if (closed) stats.archivedBoards += 1;
    if (!apply) {
      boardForProject.set(key(p._id), { boardId: null, lists: {}, members: new Set(members.map((m) => key(m.user))) });
      continue;
    }
    const board = await Board.create(doc);
    const lists = await BoardList.insertMany(defaultLists().map(({ legacyStatus, ...l }) => ({ ...l, board: board._id })));
    boardForProject.set(key(p._id), { boardId: board._id, lists: { todo: lists[0]._id, in_progress: lists[1]._id, done: lists[2]._id }, members: new Set(members.map((m) => key(m.user))) });
  }
  report.steps.boards = stats;

  // ---- 3 + 4: cards ------------------------------------------------------------------------------------------------
  const pending = await Card.find({ $or: [{ board: null }, { board: { $exists: false } }] }).sort({ createdAt: 1 }).lean();
  const cardStats = { migrated: 0, doneWithoutDoneAt: 0, assigneesAddedToBoards: 0, orphans: 0, linksCreated: 0 };
  const positions = new Map(); // listKey -> next index
  const nextPos = (listKey) => { const n = (positions.get(listKey) || 0) + 1; positions.set(listKey, n); return n * STEP; };
  let orphanBoard = null;
  const boardMemberAdds = new Map(); // boardId -> Set(userId)

  const getOrphanBoard = async () => {
    if (orphanBoard) return orphanBoard;
    const existing = await Board.findOne({ 'legacy.orphans': true }).lean();
    if (existing) {
      const lists = await BoardList.find({ board: existing._id }).sort({ position: 1 }).lean();
      orphanBoard = { boardId: existing._id, lists: { todo: lists[0]._id, in_progress: lists[1]._id, done: lists[2]._id }, members: new Set(existing.members.map((m) => key(m.user))) };
      return orphanBoard;
    }
    const admins = await User.find({ role: 'superadmin', isActive: true }).select('_id').lean();
    const adminIds = admins.length ? admins.map((a) => key(a._id)) : [key(fallbackAdmin._id)];
    if (!apply) { orphanBoard = { boardId: null, lists: {}, members: new Set(adminIds) }; return orphanBoard; }
    const board = await Board.create({
      name: ORPHAN_BOARD_NAME, createdBy: adminIds[0], color: 'slate',
      members: adminIds.map((u) => ({ user: u, role: 'admin', addedBy: adminIds[0] })),
      legacy: { orphans: true }
    });
    const lists = await BoardList.insertMany(defaultLists().map(({ legacyStatus, ...l }) => ({ ...l, board: board._id })));
    orphanBoard = { boardId: board._id, lists: { todo: lists[0]._id, in_progress: lists[1]._id, done: lists[2]._id }, members: new Set(adminIds) };
    return orphanBoard;
  };

  const ops = [];
  for (const c of pending) {
    let target = c.project ? boardForProject.get(key(c.project)) : null;
    if (!target) { target = await getOrphanBoard(); cardStats.orphans += 1; }
    const status = ['todo', 'in_progress', 'done'].includes(c.status) ? c.status : 'todo';
    const listId = target.lists[status];
    const set = { board: target.boardId, list: listId, position: nextPos(`${key(target.boardId)}:${status}`), legacy: { project: c.project || null, status: c.status || null } };

    if (status === 'done' && !c.doneAt) {
      set.doneAt = c.updatedAt || new Date();
      cardStats.doneWithoutDoneAt += 1;
      anomaly(`Card ${key(c._id)} "${c.title}" was Done without a completion time; set to its last update`);
    }
    if (c.fileLink && /^https?:\/\//i.test(c.fileLink) && !(c.links || []).length) {
      set.links = [{ url: c.fileLink, title: '', addedBy: c.createdBy, addedAt: c.createdAt }];
      cardStats.linksCreated += 1;
    }
    for (const a of c.assignees || []) {
      if (!target.members.has(key(a)) && existingUserIds.has(key(a))) {
        target.members.add(key(a));
        const k = key(target.boardId);
        if (!boardMemberAdds.has(k)) boardMemberAdds.set(k, new Set());
        boardMemberAdds.get(k).add(key(a));
        cardStats.assigneesAddedToBoards += 1;
        anomaly(`Card ${key(c._id)}: assignee ${key(a)} was not on the board; added as a member`);
      }
    }
    cardStats.migrated += 1;
    ops.push({ updateOne: { filter: { _id: c._id }, update: { $set: set } } });
  }
  if (apply) {
    if (ops.length) await Card.bulkWrite(ops, { ordered: false });
    for (const [boardId, users] of boardMemberAdds) {
      await Board.updateOne({ _id: boardId }, { $push: { members: { $each: [...users].map((u) => ({ user: u, role: 'member', addedAt: new Date() })) } } });
    }
  }
  report.steps.cards = cardStats;

  // ---- 5: CardCompletion.board ------------------------------------------------------------------------------------
  let completionsUpdated = 0;
  const unknownCompletions = [];
  const rows = await CardCompletion.find({ $or: [{ board: null }, { board: { $exists: false } }], project: { $ne: null } }).select('project').lean();
  const byProject = new Map();
  for (const r of rows) {
    const t = boardForProject.get(key(r.project));
    if (!t) { unknownCompletions.push(r._id); continue; }
    if (!byProject.has(key(r.project))) byProject.set(key(r.project), []);
    byProject.get(key(r.project)).push(r._id);
  }
  for (const [pid, ids] of byProject) {
    completionsUpdated += ids.length;
    if (apply) await CardCompletion.collection.updateMany({ _id: { $in: ids } }, { $set: { board: boardForProject.get(pid).boardId } });
  }
  report.steps.completions = { boardSet: completionsUpdated, leftWithoutBoard: unknownCompletions.length };

  // ---- 6: permissions ---------------------------------------------------------------------------------------------
  const perms = { users: 0, roles: 0 };
  for (const s of PERM_SUFFIXES) {
    perms.users += await User.countDocuments({ permissions: `projects.${s}`, $nor: [{ permissions: `boards.${s}` }] });
    perms.roles += await Role.countDocuments({ permissions: `projects.${s}`, $nor: [{ permissions: `boards.${s}` }] });
    if (apply) {
      await User.collection.updateMany({ permissions: `projects.${s}` }, { $addToSet: { permissions: `boards.${s}` } });
      await Role.collection.updateMany({ permissions: `projects.${s}` }, { $addToSet: { permissions: `boards.${s}` } });
    }
  }
  report.steps.permissions = perms;

  // ---- 7: meetings ------------------------------------------------------------------------------------------------
  let meetings = 0;
  for (const m of await Meeting.find({ project: { $ne: null }, $or: [{ board: null }, { board: { $exists: false } }] }).select('project').lean()) {
    const t = boardForProject.get(key(m.project));
    if (!t) continue;
    meetings += 1;
    if (apply) await Meeting.collection.updateOne({ _id: m._id }, { $set: { board: t.boardId } });
  }
  report.steps.meetings = { boardSet: meetings };

  return report;
}

// ---------------------------------------------------------------------------------------------------------------------
async function rollback(opts = {}) {
  const { forceRollback = false } = opts;
  const report = { mode: 'rollback', blocked: null, steps: {} };

  const migratedBoards = await Board.find({ $or: [{ legacyProject: { $ne: null } }, { 'legacy.orphans': true }] }).select('_id').lean();
  const migratedIds = migratedBoards.map((b) => b._id);
  const extraBoards = await Board.countDocuments({ _id: { $nin: migratedIds } });
  const newCards = await Card.countDocuments({ board: { $ne: null }, 'legacy.project': { $exists: false }, 'legacy.status': { $exists: false } });
  const newData = (await CardComment.countDocuments()) + (await CardActivity.countDocuments());
  if ((extraBoards || newCards || newData) && !forceRollback) {
    report.blocked = `Refusing to roll back: new data exists (${extraBoards} new board(s), ${newCards} new card(s), ${newData} comment/activity row(s)). Rolling back would discard it. Fix forward, or pass --force-rollback-discarding-new-data.`;
    return report;
  }

  // doneAt set by the migration (Done without doneAt) is left in place: it is harmless and the old code reads status.
  const cards = await Card.collection.updateMany({ legacy: { $exists: true } }, { $unset: { board: '', list: '', position: '', links: '', legacy: '' } });
  await CardCompletion.collection.updateMany({}, { $unset: { board: '' } });
  await Meeting.collection.updateMany({ board: { $exists: true } }, { $unset: { board: '' } });
  const lists = await BoardList.deleteMany({ board: { $in: migratedIds } });
  const boards = await Board.deleteMany({ _id: { $in: migratedIds } });
  if (forceRollback) {
    await CardComment.deleteMany({});
    await CardActivity.deleteMany({});
    await Card.updateMany({ board: { $ne: null } }, { $unset: { board: '', list: '', position: '' } });
    await BoardList.deleteMany({});
    await Board.deleteMany({});
  }
  for (const s of PERM_SUFFIXES) {
    await User.collection.updateMany({ permissions: `projects.${s}` }, { $pull: { permissions: `boards.${s}` } });
    await Role.collection.updateMany({ permissions: `projects.${s}` }, { $pull: { permissions: `boards.${s}` } });
  }
  report.steps = { cardsRestored: cards.modifiedCount, boardsDeleted: boards.deletedCount, listsDeleted: lists.deletedCount };
  return report;
}

// ---------------------------------------------------------------------------------------------------------------------
const printReport = (report) => {
  console.log(`\n=== Projects -> Boards migration (${report.mode}) ===`);
  if (report.preflight) console.log('Preflight:', JSON.stringify(report.preflight, null, 2));
  if (report.steps && Object.keys(report.steps).length) console.log('Steps:', JSON.stringify(report.steps, null, 2));
  if (report.anomalies && report.anomalies.length) {
    console.log(`Anomalies (${report.anomalies.length}):`);
    report.anomalies.forEach((a) => console.log(`  - ${a}`));
  }
  if (report.blocked) console.log(`\nBLOCKED: ${report.blocked}`);
  else if (report.mode === 'dry-run') console.log('\nDry run only: nothing was written. Re-run with --apply to migrate.');
};

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(`[${new Date().toISOString()}] [migrate-projects-to-boards] Connected.`);
    const report = args.rollback ? await rollback(args) : await run(args);
    printReport(report);
    await mongoose.disconnect();
    process.exit(report.blocked ? 2 : 0);
  })().catch(async (err) => {
    console.error(`[${new Date().toISOString()}] [migrate-projects-to-boards] FAILED:`, err);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { run, rollback, preflight, parseArgs };

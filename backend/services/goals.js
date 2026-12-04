// Company and team goals (ideas from Operately's goals, work maps and check-ins). A goal links KPI definitions and rolls
// up their current results (read through the KPI engine, so the numbers match the KPI pages); its owner posts
// check-ins (on track / caution / off track) at least every CHECK_IN_DAYS; it is closed as achieved, missed or dropped.
// Everyone signed in can read goals. kpis.manage creates, edits and deletes them; the owner (or kpis.manage) checks in
// and closes. Every change is audit-logged (entity 'kpi').
const Goal = require('../models/Goal');
const GoalCheckIn = require('../models/GoalCheckIn');
const KpiDefinition = require('../models/KpiDefinition');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');
const results = require('./kpi/results');
const jobRoles = require('./jobRoles');

const CHECK_IN_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLOSED = ['achieved', 'missed', 'dropped'];
const key = (id) => String(id);
const userView = (u) => (u ? { _id: key(u._id), firstName: u.firstName, lastName: u.lastName } : null);
const isManager = (viewer) => results.isManager(viewer);
const canAct = (viewer, goal) => isManager(viewer) || key(goal.owner) === key(viewer._id);

// When the current "check-in due" episode started (the last check-in, or creation), or null when none is due
function checkInDueSince(goal, now) {
  if (goal.status !== 'active') return null;
  const base = new Date((goal.lastCheckIn && goal.lastCheckIn.at) || goal.createdAt);
  return now.getTime() - base.getTime() > CHECK_IN_DAYS * DAY_MS ? base : null;
}

// Current-period KPI results of every active person, grouped by definition (one pass through the KPI read path)
async function rowsByDefinition(defIds, now) {
  const wanted = new Set(defIds.map(key));
  const out = new Map([...wanted].map((id) => [id, []]));
  if (!wanted.size) return out;
  const people = await User.find({ isActive: true, isServiceAccount: { $ne: true } }).select('firstName lastName jobRole').lean();
  if (!people.length) return out;
  const { rows } = await results.listForOwners({ ownerIds: people.map((u) => u._id), date: now, now, viewer: null, owners: new Map(people.map((u) => [key(u._id), u])) });
  for (const r of rows) if (wanted.has(key(r.definition._id))) out.get(key(r.definition._id)).push(r);
  return out;
}

const tally = (rows) => ({
  results: rows.length,
  good: rows.filter((r) => r.bucket === 'good').length,
  below: rows.filter((r) => r.bucket === 'below').length,
  awaiting: rows.filter((r) => r.bucket === 'awaiting').length
});
function rollup(goal, byDef) {
  const t = tally((goal.kpis || []).flatMap((id) => byDef.get(key(id)) || []));
  const judged = t.good + t.below;
  return { ...t, progressPct: judged ? Math.round((t.good / judged) * 100) : null };
}

function view(goal, { viewer, people, byDef, now, defNames = new Map() }) {
  const due = checkInDueSince(goal, now);
  return {
    id: key(goal._id), title: goal.title, description: goal.description || '', level: goal.level, jobRole: goal.jobRole || null,
    parent: goal.parent ? key(goal.parent) : null, owner: userView(people.get(key(goal.owner))),
    startDate: goal.startDate, endDate: goal.endDate, status: goal.status, lastCheckIn: goal.lastCheckIn || null,
    closedAt: goal.closedAt || null, closingNote: goal.closingNote || null,
    kpis: (goal.kpis || []).map(key), rollup: rollup(goal, byDef),
    // each linked KPI's name and current tally (the goals map draws them)
    kpiSummaries: (goal.kpis || []).map((id) => ({ id: key(id), name: defNames.get(key(id)) || 'KPI', ...tally(byDef.get(key(id)) || []) })),
    checkInDue: Boolean(due), canManage: isManager(viewer), canAct: canAct(viewer, goal)
  };
}

async function peopleFor(ids) {
  return new Map((await User.find({ _id: { $in: [...new Set(ids.filter(Boolean).map(key))] } }).select('firstName lastName').lean()).map((u) => [key(u._id), u]));
}

// status: 'active' (default) | 'closed' | 'all'. Company goals first, then by end date.
async function list(viewer, { status = 'active' } = {}, now = new Date()) {
  const filter = status === 'all' ? {} : status === 'closed' ? { status: { $in: CLOSED } } : { status: 'active' };
  const goals = await Goal.find(filter).sort({ endDate: 1 }).limit(300).lean();
  const kpiIds = goals.flatMap((g) => g.kpis || []);
  const [people, byDef, defs] = await Promise.all([
    peopleFor(goals.map((g) => g.owner)), rowsByDefinition(kpiIds, now),
    KpiDefinition.find({ _id: { $in: kpiIds } }).select('name').lean()
  ]);
  const defNames = new Map(defs.map((d) => [key(d._id), d.name]));
  return goals.map((g) => view(g, { viewer, people, byDef, now, defNames })).sort((a, b) => (a.level === b.level ? 0 : a.level === 'company' ? -1 : 1));
}

async function get(viewer, id, now = new Date()) {
  const goal = await Goal.findById(id).lean();
  if (!goal) throw new AppError('Goal not found', 404);
  const [byDef, defs, checkIns, children, parent] = await Promise.all([
    rowsByDefinition(goal.kpis || [], now),
    KpiDefinition.find({ _id: { $in: goal.kpis || [] } }).select('name frequency unit isArchived').lean(),
    GoalCheckIn.find({ goal: goal._id }).sort({ createdAt: -1 }).limit(50).lean(),
    Goal.find({ parent: goal._id }).select('title status level owner').lean(),
    goal.parent ? Goal.findById(goal.parent).select('title status').lean() : null
  ]);
  const people = await peopleFor([goal.owner, goal.closedBy, ...checkIns.map((c) => c.author), ...children.map((c) => c.owner)]);
  const defById = new Map(defs.map((d) => [key(d._id), d]));
  return {
    ...view(goal, { viewer, people, byDef, now, defNames: new Map(defs.map((d) => [key(d._id), d.name])) }),
    closedBy: goal.closedBy ? userView(people.get(key(goal.closedBy))) : null,
    parentGoal: parent ? { id: key(parent._id), title: parent.title, status: parent.status } : null,
    children: children.map((c) => ({ id: key(c._id), title: c.title, status: c.status, level: c.level, owner: userView(people.get(key(c.owner))) })),
    kpiDetails: (goal.kpis || []).map((id) => {
      const d = defById.get(key(id));
      const rows = byDef.get(key(id)) || [];
      return {
        id: key(id), name: d ? d.name : 'Deleted KPI', frequency: d ? d.frequency : null, unit: d ? d.unit : 'number', isArchived: d ? d.isArchived : true,
        ...tally(rows),
        people: rows.map((r) => ({ assignmentId: r.assignmentId, owner: r.owner, status: r.status, actual: r.actual, target: r.target, period: r.period.label }))
      };
    }),
    checkIns: checkIns.map((c) => ({ id: key(c._id), status: c.status, note: c.note, at: c.createdAt, author: userView(people.get(key(c.author))) }))
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------------------------------
async function checkFields(input, goalId = null) {
  if (input.owner !== undefined) {
    const owner = await User.findById(input.owner).select('isActive').lean();
    if (!owner || !owner.isActive) throw new AppError('Choose an active owner.', 400);
  }
  if (input.jobRole) await jobRoles.assertJobRoleExists(input.jobRole);
  if (input.kpis && input.kpis.length) {
    const found = await KpiDefinition.countDocuments({ _id: { $in: input.kpis }, isArchived: false });
    if (found !== new Set(input.kpis.map(key)).size) throw new AppError('Link only existing, non-archived KPIs.', 400);
  }
  if (input.parent) {
    // walk up from the new parent: it must exist, be active, and never lead back to this goal
    let cursor = await Goal.findById(input.parent).select('status parent').lean();
    if (!cursor) throw new AppError('The parent goal does not exist.', 400);
    if (cursor.status !== 'active') throw new AppError('A goal can only sit under an active goal.', 400);
    for (let depth = 0; cursor && depth < 20; depth++) {
      if (goalId && key(cursor._id) === key(goalId)) throw new AppError('A goal cannot sit under itself or one of its own sub-goals.', 400);
      cursor = cursor.parent ? await Goal.findById(cursor.parent).select('parent').lean() : null;
    }
  }
}

async function create(viewer, input, now = new Date()) {
  if (new Date(input.endDate) <= new Date(input.startDate)) throw new AppError('The end date must be after the start date.', 400);
  await checkFields(input);
  const goal = await Goal.create({
    title: input.title, description: input.description || '', level: input.level, jobRole: input.level === 'team' ? input.jobRole || null : null,
    parent: input.parent || null, owner: input.owner, startDate: input.startDate, endDate: input.endDate, kpis: [...new Set((input.kpis || []).map(key))],
    createdBy: viewer._id
  });
  await AuditLog.log({ user: viewer._id, action: 'create', entity: 'kpi', entityId: goal._id, description: `Created the goal "${goal.title}"` });
  return get(viewer, goal._id, now);
}

async function update(viewer, id, input, now = new Date()) {
  const goal = await Goal.findById(id).lean();
  if (!goal) throw new AppError('Goal not found', 404);
  if (goal.status !== 'active') throw new AppError('A closed goal cannot be edited.', 400);
  const start = input.startDate !== undefined ? input.startDate : goal.startDate;
  const end = input.endDate !== undefined ? input.endDate : goal.endDate;
  if (new Date(end) <= new Date(start)) throw new AppError('The end date must be after the start date.', 400);
  await checkFields(input, goal._id);
  const set = { updatedBy: viewer._id };
  for (const f of ['title', 'description', 'level', 'jobRole', 'parent', 'owner', 'startDate', 'endDate']) if (input[f] !== undefined) set[f] = input[f] === '' ? null : input[f];
  if (input.kpis !== undefined) set.kpis = [...new Set(input.kpis.map(key))];
  if ((set.level || goal.level) === 'company') set.jobRole = null;
  await Goal.updateOne({ _id: goal._id }, { $set: set });
  await AuditLog.log({ user: viewer._id, action: 'update', entity: 'kpi', entityId: goal._id, description: `Edited the goal "${set.title || goal.title}"` });
  return get(viewer, goal._id, now);
}

async function remove(viewer, id) {
  const goal = await Goal.findById(id).lean();
  if (!goal) throw new AppError('Goal not found', 404);
  if (await Goal.exists({ parent: goal._id })) throw new AppError('Move or delete its sub-goals first.', 400);
  await GoalCheckIn.deleteMany({ goal: goal._id });
  await Goal.deleteOne({ _id: goal._id });
  await AuditLog.log({ user: viewer._id, action: 'delete', entity: 'kpi', entityId: goal._id, description: `Deleted the goal "${goal.title}" and its check-ins` });
  return { id: key(goal._id) };
}

async function checkIn(viewer, id, { status, note }, now = new Date()) {
  const goal = await Goal.findById(id).lean();
  if (!goal) throw new AppError('Goal not found', 404);
  if (!canAct(viewer, goal)) throw new AppError('Only the goal owner or a KPI manager can check in.', 403);
  if (goal.status !== 'active') throw new AppError('This goal is closed.', 400);
  await GoalCheckIn.create({ goal: goal._id, author: viewer._id, status, note });
  await Goal.updateOne({ _id: goal._id }, { $set: { lastCheckIn: { status, at: now } } });
  return get(viewer, goal._id, now);
}

async function close(viewer, id, { status, note }, now = new Date()) {
  if (!CLOSED.includes(status)) throw new AppError('Close it as achieved, missed or dropped.', 400);
  const goal = await Goal.findById(id).lean();
  if (!goal) throw new AppError('Goal not found', 404);
  if (!canAct(viewer, goal)) throw new AppError('Only the goal owner or a KPI manager can close it.', 403);
  const res = await Goal.updateOne({ _id: goal._id, status: 'active' }, { $set: { status, closedAt: now, closedBy: viewer._id, closingNote: (note || '').trim() || null } });
  if (!res.modifiedCount) throw new AppError('This goal is already closed.', 409);
  await AuditLog.log({ user: viewer._id, action: 'status_change', entity: 'kpi', entityId: goal._id, description: `Closed the goal "${goal.title}" as ${status}` });
  return get(viewer, goal._id, now);
}

// For the goal form (kpis.manage): who can own a goal, which KPIs can be linked, which goals can be parents
async function options() {
  const [people, kpis, goals] = await Promise.all([
    User.find({ isActive: true, isServiceAccount: { $ne: true } }).select('firstName lastName').sort({ firstName: 1, lastName: 1 }).lean(),
    KpiDefinition.find({ isArchived: false }).select('name frequency jobRole').sort({ name: 1 }).lean(),
    Goal.find({ status: 'active' }).select('title level').sort({ title: 1 }).lean()
  ]);
  return {
    people: people.map(userView),
    kpis: kpis.map((d) => ({ _id: key(d._id), name: d.name, frequency: d.frequency, jobRole: d.jobRole || null })),
    goals: goals.map((g) => ({ _id: key(g._id), title: g.title, level: g.level }))
  };
}

// For the reminders: active goals whose check-in is due, with the start of that episode
async function dueCheckIns(now = new Date()) {
  const goals = await Goal.find({ status: 'active' }).select('title owner lastCheckIn createdAt status').lean();
  return goals.map((g) => ({ goal: g, since: checkInDueSince(g, now) })).filter((x) => x.since);
}

module.exports = { CHECK_IN_DAYS, checkInDueSince, list, get, create, update, remove, checkIn, close, options, dueCheckIns };

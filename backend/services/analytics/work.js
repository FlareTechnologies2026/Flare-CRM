// Work context for the Team and Reports pages: what people are doing (cards, projects, leave), delivery figures and
// lead flow. This is context for a conversation about KPI results; it never produces a score.
// Card history comes from CardCompletion (the append-only ledger); a card with several assignees counts fully for each.
const mongoose = require('mongoose');
const Card = require('../../models/Card');
const CardCompletion = require('../../models/CardCompletion');
const Project = require('../../models/Project');
const Lead = require('../../models/Lead');
const Leave = require('../../models/Leave');
const User = require('../../models/User');
const { calculateDeadlineHealth, getHealthStatus } = require('../../utils/deadlineHealth');
const { LEAD_CATEGORIES } = require('../../utils/leadCategories');
const { completionsByProject, completionsByOwnerAll, overdueCards } = require('../kpi/metrics');

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_PROJECT_STATUSES = ['planning', 'in_progress', 'review', 'on_hold'];
const OPEN_CARD_STATUSES = ['todo', 'in_progress'];
const OVERDUE_LIST_LIMIT = 100;
const COMPLETED_LIST_LIMIT = 20;

const key = (id) => String(id);
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const round1 = (n) => Math.round(n * 10) / 10;
const pct = (num, den) => (den > 0 ? round1((num / den) * 100) : null);
const daysOverdue = (deadline, now) => Math.max(1, Math.floor((now.getTime() - new Date(deadline).getTime()) / DAY_MS));

// active projects a person manages or is an active team member of
const involvementFilter = (ownerIds) => ({
  isActive: true,
  status: { $in: ACTIVE_PROJECT_STATUSES },
  $or: [{ projectManager: { $in: ownerIds } }, { team: { $elemMatch: { user: { $in: ownerIds }, isActive: true } } }]
});

/**
 * Open / overdue cards and active-project count for each owner. Two queries regardless of headcount.
 * Returns Map(ownerId -> { openCards, overdueCards, activeProjects }).
 */
async function workContext(ownerIds, now = new Date()) {
  const ids = ownerIds.map(oid);
  const owners = new Set(ids.map(key));
  const out = new Map(ids.map((id) => [key(id), { openCards: 0, overdueCards: 0, activeProjects: 0 }]));
  if (!ids.length) return out;

  const [cardRows, projects] = await Promise.all([
    Card.aggregate([
      { $match: { assignees: { $in: ids }, status: { $in: OPEN_CARD_STATUSES } } },
      { $lookup: { from: Project.collection.name, localField: 'project', foreignField: '_id', as: 'proj' } },
      { $match: { 'proj.isActive': true } },
      { $unwind: '$assignees' },
      { $match: { assignees: { $in: ids } } },
      {
        $group: {
          _id: '$assignees',
          open: { $sum: 1 },
          overdue: { $sum: { $cond: [{ $and: [{ $ne: [{ $ifNull: ['$deadline', null] }, null] }, { $lt: ['$deadline', now] }] }, 1, 0] } }
        }
      }
    ]),
    Project.find(involvementFilter(ids)).select('projectManager team.user team.isActive').lean()
  ]);

  for (const r of cardRows) {
    const o = out.get(key(r._id));
    if (o) { o.openCards = r.open; o.overdueCards = r.overdue; }
  }
  for (const p of projects) {
    const involved = new Set();
    if (p.projectManager && owners.has(key(p.projectManager))) involved.add(key(p.projectManager));
    for (const m of p.team || []) if (m.isActive !== false && owners.has(key(m.user))) involved.add(key(m.user));
    for (const id of involved) out.get(id).activeProjects += 1;
  }
  return out;
}

/** One person's work in a period: overdue cards, completions, active projects with deadline health, approved leave. */
async function personWork(ownerId, period, now = new Date()) {
  const id = oid(ownerId);

  const [overdue, completedCount, completedRows, projects, leaves] = await Promise.all([
    overdueCards([id], now, now),
    CardCompletion.countDocuments({ assignees: id, doneAt: { $gte: period.start, $lt: period.end } }),
    CardCompletion.find({ assignees: id, doneAt: { $gte: period.start, $lt: period.end } })
      .populate('project', 'name').sort({ doneAt: -1 }).limit(COMPLETED_LIST_LIMIT).lean(),
    Project.find(involvementFilter([id])).select('name projectManager status').lean(),
    Leave.find({ user: id, status: 'Approved', isActive: true, startDate: { $lt: period.end }, endDate: { $gte: period.start } })
      .select('startDate endDate days').sort({ startDate: 1 }).lean()
  ]);

  const cards = projects.length
    ? await Card.find({ project: { $in: projects.map((p) => p._id) } }).select('project status deadline').lean()
    : [];
  const byProject = new Map();
  for (const c of cards) {
    if (!byProject.has(key(c.project))) byProject.set(key(c.project), []);
    byProject.get(key(c.project)).push(c);
  }

  return {
    overdueCards: overdue
      .sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
      .slice(0, OVERDUE_LIST_LIMIT)
      .map((c) => ({ cardId: key(c._id), title: c.title, projectId: key(c.project), projectName: c.projectName, deadline: c.deadline, daysOverdue: daysOverdue(c.deadline, now) })),
    completed: {
      count: completedCount,
      rows: completedRows.map((r) => ({ title: r.title, project: r.project ? r.project.name : null, projectId: r.project ? key(r.project._id) : null, deadline: r.deadline, doneAt: r.doneAt, onTime: r.onTime }))
    },
    activeProjects: projects.map((p) => {
      const deadlineHealth = calculateDeadlineHealth(byProject.get(key(p._id)) || [], now);
      return {
        _id: key(p._id), name: p.name, status: p.status,
        role: p.projectManager && key(p.projectManager) === key(id) ? 'manager' : 'member',
        deadlineHealth, healthStatus: getHealthStatus(deadlineHealth)
      };
    }),
    leave: leaves.map((l) => ({ startDate: l.startDate, endDate: l.endDate, days: l.days }))
  };
}

/**
 * The people on active projects the viewer manages: the PM, active team members and assignees of open cards on those
 * projects. A convenience filter (there is no reporting line), not an access boundary.
 */
async function myProjectPeople(viewerId) {
  const projects = await Project.find({ projectManager: oid(viewerId), isActive: true, status: { $in: ACTIVE_PROJECT_STATUSES } })
    .select('projectManager team.user team.isActive').lean();
  if (!projects.length) return { available: false, ids: new Set() };

  const ids = new Set();
  for (const p of projects) {
    ids.add(key(p.projectManager));
    for (const m of p.team || []) if (m.isActive !== false) ids.add(key(m.user));
  }
  const cards = await Card.find({ project: { $in: projects.map((p) => p._id) }, status: { $in: OPEN_CARD_STATUSES } }).select('assignees').lean();
  for (const c of cards) for (const a of c.assignees || []) ids.add(key(a));
  return { available: true, ids };
}

// Open cards past their deadline in active projects, optionally for one project and/or one person
async function overdueOpenCards({ projectId = null, ownerId = null, now }) {
  const filter = { status: { $in: OPEN_CARD_STATUSES }, deadline: { $lt: now } };
  if (projectId) filter.project = oid(projectId);
  if (ownerId) filter.assignees = oid(ownerId);
  const cards = await Card.find(filter).select('title assignees project deadline').lean();
  if (!cards.length) return [];
  const projects = await Project.find({ _id: { $in: [...new Set(cards.map((c) => key(c.project)))] }, isActive: true }).select('name').lean();
  const names = new Map(projects.map((p) => [key(p._id), p.name]));
  return cards.filter((c) => names.has(key(c.project))).map((c) => ({ ...c, projectName: names.get(key(c.project)) }));
}

/** Delivery over a period: completions and on-time rate by project and by person, plus what is overdue right now. */
async function deliveryReport({ period, projectId = null, ownerId = null, now = new Date() }) {
  const [byProjectMap, byOwnerMap, overdue, firstDone] = await Promise.all([
    completionsByProject({ projectIds: projectId ? [oid(projectId)] : null, ownerId: ownerId ? oid(ownerId) : null, start: period.start, end: period.end }),
    completionsByOwnerAll({ start: period.start, end: period.end, projectId: projectId ? oid(projectId) : null }),
    overdueOpenCards({ projectId, ownerId, now }),
    CardCompletion.findOne().sort({ doneAt: 1 }).select('doneAt').lean()
  ]);

  const overdueByProject = new Map();
  const overdueByOwner = new Map();
  for (const c of overdue) {
    overdueByProject.set(key(c.project), (overdueByProject.get(key(c.project)) || 0) + 1);
    for (const a of c.assignees || []) overdueByOwner.set(key(a), (overdueByOwner.get(key(a)) || 0) + 1);
  }

  // projects
  const projectIds = new Set([...byProjectMap.keys(), ...overdueByProject.keys()]);
  const projectDocs = projectIds.size ? await Project.find({ _id: { $in: [...projectIds].map(oid) } }).select('name').lean() : [];
  const projectNames = new Map(projectDocs.map((p) => [key(p._id), p.name]));
  const byProject = [...projectIds].map((id) => {
    const c = byProjectMap.get(id) || { total: 0, withDeadline: 0, onTime: 0 };
    return { projectId: id, name: projectNames.get(id) || 'Unknown project', completed: c.total, onTime: c.onTime, withDeadline: c.withDeadline, onTimePct: pct(c.onTime, c.withDeadline), overdueNow: overdueByProject.get(id) || 0 };
  }).sort((a, b) => b.overdueNow - a.overdueNow || b.completed - a.completed || a.name.localeCompare(b.name));

  // people: active, non-service users only
  const personIds = new Set([...byOwnerMap.keys(), ...overdueByOwner.keys()]);
  if (ownerId) { for (const id of [...personIds]) if (id !== key(ownerId)) personIds.delete(id); }
  const users = personIds.size
    ? await User.find({ _id: { $in: [...personIds].map(oid) }, isActive: true, isServiceAccount: { $ne: true } }).select('firstName lastName jobRole').lean()
    : [];
  const byPerson = users.map((u) => {
    const c = byOwnerMap.get(key(u._id)) || { total: 0, withDeadline: 0, onTime: 0 };
    return {
      userId: key(u._id), name: `${u.firstName} ${u.lastName}`, jobRole: u.jobRole || null,
      completed: c.total, onTime: c.onTime, withDeadline: c.withDeadline, onTimePct: pct(c.onTime, c.withDeadline), overdueNow: overdueByOwner.get(key(u._id)) || 0
    };
  }).sort((a, b) => b.overdueNow - a.overdueNow || b.completed - a.completed || a.name.localeCompare(b.name));

  // overdue list (with assignee names)
  const assigneeIds = [...new Set(overdue.flatMap((c) => (c.assignees || []).map(key)))];
  const assignees = assigneeIds.length ? await User.find({ _id: { $in: assigneeIds.map(oid) } }).select('firstName lastName').lean() : [];
  const assigneeName = new Map(assignees.map((u) => [key(u._id), `${u.firstName} ${u.lastName}`]));
  const overdueNow = overdue
    .sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
    .slice(0, OVERDUE_LIST_LIMIT)
    .map((c) => ({
      cardId: key(c._id), title: c.title, projectId: key(c.project), projectName: c.projectName, deadline: c.deadline,
      daysOverdue: daysOverdue(c.deadline, now), assignees: (c.assignees || []).map((a) => assigneeName.get(key(a)) || 'Deleted user')
    }));

  return { byProject, byPerson, overdueNow, overdueTotal: overdue.length, cardHistoryStart: firstDone ? firstDone.doneAt : null };
}

async function leadsIn(period) {
  const match = { isActive: true, createdAt: { $gte: period.start, $lt: period.end } };
  const [facets, won] = await Promise.all([
    Lead.aggregate([
      { $match: match },
      {
        $facet: {
          total: [{ $count: 'n' }],
          bySource: [{ $group: { _id: '$source', count: { $sum: 1 } } }],
          byCategory: [{ $group: { _id: { $cond: [{ $in: ['$category', LEAD_CATEGORIES] }, '$category', 'uncategorised'] }, count: { $sum: 1 } } }]
        }
      }
    ]),
    Lead.countDocuments({ isActive: true, wonDate: { $gte: period.start, $lt: period.end } })
  ]);
  const f = facets[0] || { total: [], bySource: [], byCategory: [] };
  const list = (rows) => rows.map((r) => ({ key: r._id == null ? 'unknown' : r._id, count: r.count })).sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)));
  return { created: { total: f.total[0] ? f.total[0].n : 0, bySource: list(f.bySource), byCategory: list(f.byCategory) }, won: { total: won } };
}

/** Leads created and won in a period and the one before. Investors live in their own collection and are never counted. */
async function leadFlow({ period, previousPeriod }) {
  const [current, previous] = await Promise.all([leadsIn(period), leadsIn(previousPeriod)]);
  return { ...current, previous };
}

module.exports = { workContext, personWork, myProjectPeople, deliveryReport, leadFlow, involvementFilter };

// The catalogue of automatic KPI metrics. Each metric is computed in BATCH: one aggregation for all owners at once.
// Add a metric here and it becomes selectable in the Library; nothing else needs to change.
const CardCompletion = require('../../models/CardCompletion');
const Card = require('../../models/Card');
const Project = require('../../models/Project');
const Lead = require('../../models/Lead');
const { calculateDeadlineHealth } = require('../../utils/deadlineHealth');

const RECORD_LIMIT = 200;
const ACTIVE_PROJECT_STATUSES = ['planning', 'in_progress', 'review', 'on_hold'];
const LEAD_SOURCES = Lead.schema.path('source').enumValues;

const key = (id) => String(id);
const forOwners = (owners, from) => new Map(owners.map((o) => [key(o), from(key(o))]));

// completions per owner (a card with several assignees counts for each of them)
async function completionsByOwner(ownerIds, start, end) {
  const rows = await CardCompletion.aggregate([
    { $match: { assignees: { $in: ownerIds }, doneAt: { $gte: start, $lt: end } } },
    { $unwind: '$assignees' },
    { $match: { assignees: { $in: ownerIds } } },
    {
      $group: {
        _id: '$assignees',
        total: { $sum: 1 },
        withDeadline: { $sum: { $cond: [{ $ne: ['$onTime', null] }, 1, 0] } },
        onTime: { $sum: { $cond: [{ $eq: ['$onTime', true] }, 1, 0] } }
      }
    }
  ]);
  return new Map(rows.map((r) => [key(r._id), r]));
}

// completions per owner for EVERY assignee of a card completed in the period (no owner list needed)
async function completionsByOwnerAll({ start, end, projectId = null }) {
  const match = { doneAt: { $gte: start, $lt: end } };
  if (projectId) match.project = projectId;
  const rows = await CardCompletion.aggregate([
    { $match: match },
    { $unwind: '$assignees' },
    {
      $group: {
        _id: '$assignees',
        total: { $sum: 1 },
        withDeadline: { $sum: { $cond: [{ $ne: ['$onTime', null] }, 1, 0] } },
        onTime: { $sum: { $cond: [{ $eq: ['$onTime', true] }, 1, 0] } }
      }
    }
  ]);
  return new Map(rows.map((r) => [key(r._id), r]));
}

// completions per project (same onTime semantics). projectIds = null means every project.
async function completionsByProject({ projectIds = null, ownerId = null, start, end }) {
  const match = { doneAt: { $gte: start, $lt: end } };
  if (projectIds) match.project = { $in: projectIds };
  if (ownerId) match.assignees = ownerId;
  const rows = await CardCompletion.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$project',
        total: { $sum: 1 },
        withDeadline: { $sum: { $cond: [{ $ne: ['$onTime', null] }, 1, 0] } },
        onTime: { $sum: { $cond: [{ $eq: ['$onTime', true] }, 1, 0] } }
      }
    }
  ]);
  return new Map(rows.map((r) => [key(r._id), { total: r.total, withDeadline: r.withDeadline, onTime: r.onTime }]));
}

async function completedCardRows(ownerId, start, end) {
  const rows = await CardCompletion.find({ assignees: ownerId, doneAt: { $gte: start, $lt: end } })
    .populate('project', 'name').sort({ doneAt: -1 }).limit(RECORD_LIMIT).lean();
  return rows.map((r) => ({ title: r.title, project: r.project ? r.project.name : null, deadline: r.deadline, doneAt: r.doneAt, onTime: r.onTime }));
}

// Open cards past their deadline in active projects (shared by compute and sourceRecords)
async function overdueCards(ownerIds, end, asOf) {
  const cutoff = new Date(Math.min(new Date(asOf).getTime(), new Date(end).getTime()));
  const cards = await Card.find({ assignees: { $in: ownerIds }, status: { $in: ['todo', 'in_progress'] }, deadline: { $lt: cutoff } })
    .select('title assignees project deadline').lean();
  if (!cards.length) return [];
  const projects = await Project.find({ _id: { $in: [...new Set(cards.map((c) => key(c.project)))] }, isActive: true }).select('name').lean();
  const names = new Map(projects.map((p) => [key(p._id), p.name]));
  return cards.filter((c) => names.has(key(c.project))).map((c) => ({ ...c, projectName: names.get(key(c.project)) }));
}

// Deadline health of each active project managed by any of the owners
async function healthByProject(ownerIds, asOf) {
  const projects = await Project.find({ projectManager: { $in: ownerIds }, isActive: true, status: { $in: ACTIVE_PROJECT_STATUSES } })
    .select('name projectManager').lean();
  if (!projects.length) return [];
  const cards = await Card.find({ project: { $in: projects.map((p) => p._id) } }).select('project status deadline').lean();
  const byProject = new Map();
  for (const c of cards) {
    const k = key(c.project);
    if (!byProject.has(k)) byProject.set(k, []);
    byProject.get(k).push(c);
  }
  return projects.map((p) => ({
    name: p.name,
    manager: key(p.projectManager),
    health: calculateDeadlineHealth(byProject.get(key(p._id)) || [], asOf)
  }));
}

const CATALOGUE = {
  cards_completed: {
    key: 'cards_completed',
    label: 'Cards completed',
    description: 'Counts the cards you were assigned to that were marked Done in the period. A card with several assignees counts in full for each of them. Periods run on India time (IST): a card finished at 11:59 pm on the last day still counts in that period.',
    unit: 'count', direction: 'higher_is_better', accumulates: true, teamOutcome: false,
    params: {},
    recordsType: 'cards',
    async compute({ ownerIds, start, end }) {
      const by = await completionsByOwner(ownerIds, start, end);
      return forOwners(ownerIds, (o) => ({ value: by.has(o) ? by.get(o).total : 0, detail: null }));
    },
    async sourceRecords({ ownerId, start, end }) { return completedCardRows(ownerId, start, end); }
  },

  cards_on_time_rate: {
    key: 'cards_on_time_rate',
    label: 'On-time completion rate',
    description: 'Of the cards you completed in the period that had a deadline, the percentage finished on or before that deadline. Cards without a deadline are left out, and their number is shown. Periods run on India time (IST).',
    unit: 'percent', direction: 'higher_is_better', accumulates: false, teamOutcome: false,
    params: {},
    recordsType: 'cards',
    noDataNote: 'No cards with deadlines were completed in this period.',
    async compute({ ownerIds, start, end }) {
      const by = await completionsByOwner(ownerIds, start, end);
      return forOwners(ownerIds, (o) => {
        const r = by.get(o) || { total: 0, withDeadline: 0, onTime: 0 };
        return {
          value: r.withDeadline > 0 ? Math.round((r.onTime / r.withDeadline) * 1000) / 10 : null,
          detail: { onTime: r.onTime, withDeadline: r.withDeadline, withoutDeadline: r.total - r.withDeadline }
        };
      });
    },
    async sourceRecords({ ownerId, start, end }) { return completedCardRows(ownerId, start, end); }
  },

  cards_overdue_open: {
    key: 'cards_overdue_open',
    label: 'Overdue open cards',
    description: 'How many of your cards that are still To do or In progress are past their deadline, in projects that are still active. This is a snapshot of the moment it is read; for a finished period it shows the figure as of when the period was closed.',
    unit: 'count', direction: 'lower_is_better', accumulates: false, teamOutcome: false,
    params: {},
    recordsType: 'cards',
    pointInTime: true,
    async compute({ ownerIds, end, asOf }) {
      const owners = new Set(ownerIds.map(key));
      const counts = new Map();
      for (const c of await overdueCards(ownerIds, end, asOf)) {
        for (const a of c.assignees) if (owners.has(key(a))) counts.set(key(a), (counts.get(key(a)) || 0) + 1);
      }
      return forOwners(ownerIds, (o) => ({ value: counts.get(o) || 0, detail: null }));
    },
    async sourceRecords({ ownerId, end, asOf }) {
      return (await overdueCards([ownerId], end, asOf)).slice(0, RECORD_LIMIT)
        .map((c) => ({ title: c.title, project: c.projectName, deadline: c.deadline, doneAt: null, onTime: null }));
    }
  },

  projects_completed_as_pm: {
    key: 'projects_completed_as_pm',
    label: 'Projects completed as project manager',
    description: 'Counts projects you manage that were marked Completed in the period, by the date they were completed. Periods run on India time (IST).',
    unit: 'count', direction: 'higher_is_better', accumulates: true, teamOutcome: false,
    params: {},
    recordsType: 'projects',
    async compute({ ownerIds, start, end }) {
      const rows = await Project.aggregate([
        { $match: { projectManager: { $in: ownerIds }, status: 'completed', isActive: true, actualEndDate: { $gte: start, $lt: end } } },
        { $group: { _id: '$projectManager', n: { $sum: 1 } } }
      ]);
      const by = new Map(rows.map((r) => [key(r._id), r.n]));
      return forOwners(ownerIds, (o) => ({ value: by.get(o) || 0, detail: null }));
    },
    async sourceRecords({ ownerId, start, end }) {
      const rows = await Project.find({ projectManager: ownerId, status: 'completed', isActive: true, actualEndDate: { $gte: start, $lt: end } })
        .select('name actualEndDate').sort({ actualEndDate: -1 }).limit(RECORD_LIMIT).lean();
      return rows.map((p) => ({ name: p.name, completedAt: p.actualEndDate }));
    }
  },

  pm_projects_avg_health: {
    key: 'pm_projects_avg_health',
    label: 'Average deadline health of my projects',
    description: 'The average deadline health (the same percentage shown on each project page) across the active projects you manage. It is a snapshot of the moment it is read; for a finished period it shows the figure as of when the period was closed.',
    unit: 'percent', direction: 'higher_is_better', accumulates: false, teamOutcome: false,
    params: {},
    recordsType: 'project_health',
    pointInTime: true,
    noDataNote: 'You have no active projects to measure.',
    async compute({ ownerIds, asOf }) {
      const list = await healthByProject(ownerIds, asOf);
      return forOwners(ownerIds, (o) => {
        const mine = list.filter((p) => p.manager === o);
        return {
          value: mine.length ? Math.round((mine.reduce((s, p) => s + p.health, 0) / mine.length) * 10) / 10 : null,
          detail: { projects: mine.length }
        };
      });
    },
    async sourceRecords({ ownerId, asOf }) {
      return (await healthByProject([ownerId], asOf)).map((p) => ({ name: p.name, health: p.health }));
    }
  },

  leads_created: {
    key: 'leads_created',
    label: 'Leads created',
    description: 'Counts new Leads added to the CRM in the period, optionally only those from one lead source. Investors are not counted. Leads are not tied to a person, so this is a team outcome and every owner sees the same number. Periods run on India time (IST).',
    unit: 'count', direction: 'higher_is_better', accumulates: true, teamOutcome: true,
    params: { source: { optional: true, values: LEAD_SOURCES } },
    recordsType: 'leads_by_source',
    async compute({ ownerIds, start, end, params }) {
      const filter = { createdAt: { $gte: start, $lt: end } };
      if (params && params.source) filter.source = params.source;
      const n = await Lead.countDocuments(filter);
      return forOwners(ownerIds, () => ({ value: n, detail: null }));
    },
    async sourceRecords({ start, end, params }) {
      const filter = { createdAt: { $gte: start, $lt: end } };
      if (params && params.source) filter.source = params.source;
      const rows = await Lead.aggregate([{ $match: filter }, { $group: { _id: '$source', n: { $sum: 1 } } }, { $sort: { n: -1 } }]);
      return rows.map((r) => ({ source: r._id, count: r.n }));
    }
  }
};

const badRequest = (message) => {
  const e = new Error(message);
  e.statusCode = 400;
  e.isOperational = true;
  return e;
};

// Throws a readable 400 if the key or params are not valid; returns the cleaned params.
function validateParams(metricKey, params) {
  const metric = CATALOGUE[metricKey];
  if (!metric) throw badRequest('Choose a metric from the list.');
  const input = params && typeof params === 'object' ? params : {};
  const clean = {};
  for (const [name, spec] of Object.entries(metric.params)) {
    const v = input[name];
    if (v === undefined || v === null || v === '') {
      if (!spec.optional) throw badRequest(`${name} is required for this metric.`);
      continue;
    }
    if (!spec.values.includes(v)) throw badRequest(`"${v}" is not a valid ${name} for this metric.`);
    clean[name] = v;
  }
  for (const name of Object.keys(input)) {
    if (!(name in metric.params) && input[name] !== undefined && input[name] !== null && input[name] !== '') throw badRequest(`This metric has no "${name}" option.`);
  }
  return clean;
}

// The catalogue as sent to the browser (no functions)
function publicCatalogue() {
  return Object.values(CATALOGUE).map((m) => ({
    key: m.key, label: m.label, description: m.description, unit: m.unit, direction: m.direction,
    accumulates: m.accumulates, teamOutcome: m.teamOutcome, pointInTime: Boolean(m.pointInTime), recordsType: m.recordsType,
    params: Object.fromEntries(Object.entries(m.params).map(([k, v]) => [k, { optional: v.optional, values: v.values }]))
  }));
}

module.exports = { CATALOGUE, validateParams, publicCatalogue, LEAD_SOURCES, completionsByOwner, completionsByOwnerAll, completionsByProject, overdueCards };

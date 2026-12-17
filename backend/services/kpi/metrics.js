// The catalogue of automatic KPI metrics. Each metric is computed in BATCH: one aggregation for all owners at once.
// Add a metric here and it becomes selectable in the Library; nothing else needs to change.
const CardCompletion = require('../../models/CardCompletion');
const Card = require('../../models/Card');
const Board = require('../../models/Board');
const Lead = require('../../models/Lead');
const { openCardFilter } = require('../boards/queries');
const { openTrelloCards } = require('../trello/openCards');

const RECORD_LIMIT = 200;
const LEAD_SOURCES = Lead.schema.path('source').enumValues;

const RETIRED_MESSAGE = 'This metric was retired with the move to Boards. Archive this KPI.';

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
async function completionsByOwnerAll({ start, end, boardId = null }) {
  const match = { doneAt: { $gte: start, $lt: end } };
  if (boardId) match.board = boardId;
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

// completions per board (same onTime semantics). boardIds = null means every board, Trello boards included: those have the
// key "trello:<board id>" and carry their name. CRM rows with no board (history of deleted projects) have the key "null".
async function completionsByBoard({ boardIds = null, ownerId = null, start, end }) {
  const match = { doneAt: { $gte: start, $lt: end } };
  if (boardIds) match.board = { $in: boardIds };
  if (ownerId) match.assignees = ownerId;
  const rows = await CardCompletion.aggregate([
    { $match: match },
    {
      $group: {
        _id: { $cond: [{ $eq: ['$source', 'trello'] }, { $concat: ['trello:', '$trello.boardId'] }, '$board'] },
        name: { $last: '$trello.boardName' },
        total: { $sum: 1 },
        withDeadline: { $sum: { $cond: [{ $ne: ['$onTime', null] }, 1, 0] } },
        onTime: { $sum: { $cond: [{ $eq: ['$onTime', true] }, 1, 0] } }
      }
    }
  ]);
  return new Map(rows.map((r) => [key(r._id), { total: r.total, withDeadline: r.withDeadline, onTime: r.onTime, name: r.name || null }]));
}

// For a lean CardCompletion with `board` populated
const completionBoardName = (r) => (r.board ? r.board.name : (r.trello && r.trello.boardName) || null);
const trelloLink = (r) => (r.source === 'trello' ? { source: 'trello', url: r.trello && r.trello.url } : {});

async function completedCardRows(ownerId, start, end) {
  const rows = await CardCompletion.find({ assignees: ownerId, doneAt: { $gte: start, $lt: end } })
    .populate('board', 'name').sort({ doneAt: -1 }).limit(RECORD_LIMIT).lean();
  return rows.map((r) => ({ title: r.title, board: completionBoardName(r), deadline: r.deadline, doneAt: r.doneAt, onTime: r.onTime, ...trelloLink(r) }));
}

// Open cards past their deadline on boards and lists that are not archived, in the CRM and on linked Trello boards (shared
// by compute and sourceRecords). Trello cards have no `board`; they carry `source`, `url` and `trelloBoardId`.
async function overdueCards(ownerIds, end, asOf) {
  const cutoff = new Date(Math.min(new Date(asOf).getTime(), new Date(end).getTime()));
  const [crm, trello] = await Promise.all([
    overdueCrmCards(ownerIds, cutoff),
    openTrelloCards({ assignees: { $in: ownerIds }, due: { $ne: null, $lt: cutoff } })
  ]);
  return [...crm, ...trello];
}

async function overdueCrmCards(ownerIds, cutoff) {
  const cards = await Card.find(await openCardFilter({ assignees: { $in: ownerIds }, deadline: { $lt: cutoff } }))
    .select('title assignees board deadline').lean();
  if (!cards.length) return [];
  const boards = await Board.find({ _id: { $in: [...new Set(cards.map((c) => key(c.board)))] } }).select('name').lean();
  const names = new Map(boards.map((b) => [key(b._id), b.name]));
  return cards.filter((c) => names.has(key(c.board))).map((c) => ({ ...c, boardName: names.get(key(c.board)) }));
}

const CATALOGUE = {
  cards_completed: {
    key: 'cards_completed',
    label: 'Cards completed',
    description: 'Counts the cards you were assigned to that were marked Done in the period, on CRM boards and linked Trello boards. A card with several assignees counts in full for each of them. Periods run on India time (IST): a card finished at 11:59 pm on the last day still counts in that period.',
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
    description: 'Of the cards you completed in the period (on CRM boards and linked Trello boards) that had a deadline, the percentage finished on or before that deadline. Cards without a deadline are left out, and their number is shown. Periods run on India time (IST).',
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
    description: 'How many of your cards are not complete and are past their due date, on boards that are not archived and on linked Trello boards. This is a snapshot of the moment it is read; for a finished period it shows the figure as of when the period was closed.',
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
        .map((c) => ({ title: c.title, board: c.boardName, deadline: c.deadline, doneAt: null, onTime: null, ...(c.source ? { source: c.source, url: c.url } : {}) }));
    }
  },

  projects_completed_as_pm: {
    key: 'projects_completed_as_pm',
    label: 'Projects completed as project manager (retired)',
    description: 'Retired with the move to Boards. Past results are kept; no new figures are calculated.',
    unit: 'count', direction: 'higher_is_better', accumulates: false, teamOutcome: false,
    params: {},
    recordsType: 'projects',
    retired: true,
    async compute() { throw new Error(RETIRED_MESSAGE); },
    async sourceRecords() { return []; }
  },

  pm_projects_avg_health: {
    key: 'pm_projects_avg_health',
    label: 'Average deadline health of my projects (retired)',
    description: 'Retired with the move to Boards. Past results are kept; no new figures are calculated.',
    unit: 'percent', direction: 'higher_is_better', accumulates: false, teamOutcome: false,
    params: {},
    recordsType: 'project_health',
    retired: true,
    async compute() { throw new Error(RETIRED_MESSAGE); },
    async sourceRecords() { return []; }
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
  if (metric.retired) throw badRequest('That metric was retired with the move to Boards. Choose another.');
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
  return Object.values(CATALOGUE).filter((m) => !m.retired).map((m) => ({
    key: m.key, label: m.label, description: m.description, unit: m.unit, direction: m.direction,
    accumulates: m.accumulates, teamOutcome: m.teamOutcome, pointInTime: Boolean(m.pointInTime), recordsType: m.recordsType,
    params: Object.fromEntries(Object.entries(m.params).map(([k, v]) => [k, { optional: v.optional, values: v.values }]))
  }));
}

module.exports = { CATALOGUE, validateParams, publicCatalogue, LEAD_SOURCES, completionsByOwner, completionsByOwnerAll, completionsByBoard, overdueCards, completionBoardName, trelloLink };

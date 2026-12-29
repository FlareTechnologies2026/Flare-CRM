// Work context for the Team and Reports pages: what people are doing (cards, boards, leave), delivery figures and
// lead flow. This is context for a conversation about KPI results; it never produces a score.
// Card history comes from CardCompletion (the append-only ledger); a card with several assignees counts fully for each.
const mongoose = require('mongoose');
const Card = require('../../models/Card');
const CardCompletion = require('../../models/CardCompletion');
const Board = require('../../models/Board');
const Lead = require('../../models/Lead');
const Leave = require('../../models/Leave');
const User = require('../../models/User');
const { LEAD_CATEGORIES } = require('../../utils/leadCategories');
const { completionsByBoard, completionsByOwnerAll, overdueCards, completionBoardName, trelloLink } = require('../kpi/metrics');
const { openCardFilter } = require('../boards/queries');
const { openTrelloCards } = require('../trello/openCards');

const DAY_MS = 24 * 60 * 60 * 1000;
const OVERDUE_LIST_LIMIT = 100;
const COMPLETED_LIST_LIMIT = 20;

const key = (id) => String(id);
const oid = (id) => new mongoose.Types.ObjectId(String(id));
// A card's board as a map key. Trello boards are not CRM boards, so theirs can't be used as a board id or in a link.
const boardKey = (c) => (c.source === 'trello' ? `trello:${c.trelloBoardId}` : key(c.board));
const isTrelloKey = (k) => k.startsWith('trello:');
const cardRef = (c) => ({ cardId: key(c._id), title: c.title, boardId: c.board ? key(c.board) : null, boardName: c.boardName, ...(c.source ? { source: c.source, url: c.url } : {}) });
const round1 = (n) => Math.round(n * 10) / 10;
const pct = (num, den) => (den > 0 ? round1((num / den) * 100) : null);
const daysOverdue = (deadline, now) => Math.max(1, Math.floor((now.getTime() - new Date(deadline).getTime()) / DAY_MS));

/**
 * Open / overdue cards and active-board count for each owner.
 * An "active board" is a non-archived board the person is a member of AND has at least one open assigned card on, or a
 * linked Trello board they have an open card on.
 * Returns Map(ownerId -> { openCards, overdueCards, activeBoards }).
 */
async function workContext(ownerIds, now = new Date()) {
  const ids = ownerIds.map(oid);
  const out = new Map(ids.map((id) => [key(id), { openCards: 0, overdueCards: 0, activeBoards: 0 }]));
  if (!ids.length) return out;

  const cards = await Card.find(await openCardFilter({ assignees: { $in: ids } })).select('board assignees deadline').lean();
  const liveBoards = new Map(
    (await Board.find({ _id: { $in: [...new Set(cards.map((c) => key(c.board)))] }, archivedAt: null }).select('members.user').lean())
      .map((b) => [key(b._id), new Set(b.members.map((m) => key(m.user)))])
  );
  const boardsSeen = new Map(ids.map((id) => [key(id), new Set()]));

  for (const c of cards) {
    if (!liveBoards.has(key(c.board))) continue;
    for (const a of c.assignees) {
      const o = out.get(key(a));
      if (!o) continue;
      o.openCards += 1;
      if (c.deadline && new Date(c.deadline) < now) o.overdueCards += 1;
      if (liveBoards.get(key(c.board)).has(key(a))) boardsSeen.get(key(a)).add(key(c.board));
    }
  }
  for (const c of await openTrelloCards({ assignees: { $in: ids } })) {
    for (const a of c.assignees) {
      const o = out.get(key(a));
      if (!o) continue;
      o.openCards += 1;
      if (c.deadline && new Date(c.deadline) < now) o.overdueCards += 1;
      boardsSeen.get(key(a)).add(boardKey(c));
    }
  }
  for (const [id, set] of boardsSeen) out.get(id).activeBoards = set.size;
  return out;
}

/** One person's work in a period: overdue cards, completions, their boards, approved leave. */
async function personWork(ownerId, period, now = new Date()) {
  const id = oid(ownerId);

  const [overdue, completedCount, completedRows, memberBoards, leaves] = await Promise.all([
    overdueCards([id], now, now),
    CardCompletion.countDocuments({ assignees: id, doneAt: { $gte: period.start, $lt: period.end } }),
    CardCompletion.find({ assignees: id, doneAt: { $gte: period.start, $lt: period.end } })
      .populate('board', 'name').sort({ doneAt: -1 }).limit(COMPLETED_LIST_LIMIT).lean(),
    Board.find({ archivedAt: null, 'members.user': id }).select('name members').lean(),
    Leave.find({ user: id, status: 'Approved', isActive: true, startDate: { $lt: period.end }, endDate: { $gte: period.start } })
      .select('startDate endDate days').sort({ startDate: 1 }).lean()
  ]);

  const open = memberBoards.length
    ? await Card.find(await openCardFilter({ board: { $in: memberBoards.map((b) => b._id) }, assignees: id })).select('board deadline').lean()
    : [];
  const perBoard = new Map();
  for (const c of open) {
    const r = perBoard.get(key(c.board)) || { openCards: 0, overdueCards: 0 };
    r.openCards += 1;
    if (c.deadline && new Date(c.deadline) < now) r.overdueCards += 1;
    perBoard.set(key(c.board), r);
  }

  return {
    overdueCards: overdue
      .sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
      .slice(0, OVERDUE_LIST_LIMIT)
      .map((c) => ({ ...cardRef(c), deadline: c.deadline, daysOverdue: daysOverdue(c.deadline, now) })),
    completed: {
      count: completedCount,
      rows: completedRows.map((r) => ({
        title: r.title,
        board: completionBoardName(r),
        boardId: r.board ? key(r.board._id) : null,
        deadline: r.deadline, doneAt: r.doneAt, onTime: r.onTime, ...trelloLink(r)
      }))
    },
    boards: memberBoards.map((b) => {
      const mine = b.members.find((m) => key(m.user) === key(id));
      const c = perBoard.get(key(b._id)) || { openCards: 0, overdueCards: 0 };
      return { _id: key(b._id), name: b.name, role: mine ? mine.role : 'member', openCards: c.openCards, overdueCards: c.overdueCards };
    }).sort((a, b) => b.overdueCards - a.overdueCards || b.openCards - a.openCards || a.name.localeCompare(b.name)),
    leave: leaves.map((l) => ({ startDate: l.startDate, endDate: l.endDate, days: l.days }))
  };
}

/**
 * The people on non-archived boards the viewer administers: the board's members plus assignees of its open cards.
 * A convenience filter (there is no reporting line), not an access boundary.
 */
async function myBoardPeople(viewerId) {
  const boards = await Board.find({ archivedAt: null, members: { $elemMatch: { user: oid(viewerId), role: 'admin' } } })
    .select('members.user').lean();
  if (!boards.length) return { available: false, ids: new Set() };

  const ids = new Set();
  for (const b of boards) for (const m of b.members) ids.add(key(m.user));
  const cards = await Card.find(await openCardFilter({ board: { $in: boards.map((b) => b._id) } })).select('assignees').lean();
  for (const c of cards) for (const a of c.assignees || []) ids.add(key(a));
  return { available: true, ids };
}

// Open cards past their due date on boards that are not archived, optionally for one (CRM) board and/or one person.
// Linked Trello boards are included unless one CRM board was asked for.
async function overdueOpenCards({ boardId = null, ownerId = null, now }) {
  const trello = boardId ? [] : await openTrelloCards({ due: { $ne: null, $lt: now }, ...(ownerId ? { assignees: oid(ownerId) } : {}) });
  return [...await overdueOnBoards({ boardId, ownerId, now }), ...trello];
}

async function overdueOnBoards({ boardId, ownerId, now }) {
  const extra = { deadline: { $lt: now } };
  if (boardId) extra.board = oid(boardId);
  if (ownerId) extra.assignees = oid(ownerId);
  const cards = await Card.find(await openCardFilter(extra)).select('title assignees board deadline').lean();
  if (!cards.length) return [];
  const boards = await Board.find({ _id: { $in: [...new Set(cards.map((c) => key(c.board)))] }, archivedAt: null }).select('name').lean();
  const names = new Map(boards.map((b) => [key(b._id), b.name]));
  return cards.filter((c) => names.has(key(c.board))).map((c) => ({ ...c, boardName: names.get(key(c.board)) }));
}

/** Delivery over a period: completions and on-time rate by board and by person, plus what is overdue right now. */
async function deliveryReport({ period, boardId = null, ownerId = null, now = new Date() }) {
  const [byBoardMap, byOwnerMap, overdue, firstDone] = await Promise.all([
    completionsByBoard({ boardIds: boardId ? [oid(boardId)] : null, ownerId: ownerId ? oid(ownerId) : null, start: period.start, end: period.end }),
    completionsByOwnerAll({ start: period.start, end: period.end, boardId: boardId ? oid(boardId) : null }),
    overdueOpenCards({ boardId, ownerId, now }),
    CardCompletion.findOne().sort({ doneAt: 1 }).select('doneAt').lean()
  ]);

  const overdueByBoard = new Map();
  const trelloNames = new Map([...byBoardMap].filter(([k]) => isTrelloKey(k)).map(([k, v]) => [k, v.name]));
  const overdueByOwner = new Map();
  for (const c of overdue) {
    overdueByBoard.set(boardKey(c), (overdueByBoard.get(boardKey(c)) || 0) + 1);
    if (c.source === 'trello') trelloNames.set(boardKey(c), c.boardName);
    for (const a of c.assignees || []) overdueByOwner.set(key(a), (overdueByOwner.get(key(a)) || 0) + 1);
  }

  // boards. The key "null" is completions recorded before Boards whose project no longer exists.
  const boardKeys = new Set([...byBoardMap.keys(), ...overdueByBoard.keys()]);
  const isUnknown = (k) => k === 'null' || k === 'undefined';
  const realIds = [...boardKeys].filter((k) => !isUnknown(k) && !isTrelloKey(k));
  const boardDocs = realIds.length ? await Board.find({ _id: { $in: realIds.map(oid) } }).select('name').lean() : [];
  const boardNames = new Map(boardDocs.map((b) => [key(b._id), b.name]));
  const byBoard = [...boardKeys].map((id) => {
    const c = byBoardMap.get(id) || { total: 0, withDeadline: 0, onTime: 0 };
    return {
      key: id, // unique even when there is no CRM board to link to
      boardId: isUnknown(id) || isTrelloKey(id) ? null : id,
      name: boardNames.get(id) || trelloNames.get(id) || 'Unknown board',
      ...(isTrelloKey(id) ? { source: 'trello' } : {}),
      completed: c.total, onTime: c.onTime, withDeadline: c.withDeadline, onTimePct: pct(c.onTime, c.withDeadline), overdueNow: overdueByBoard.get(id) || 0
    };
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
      ...cardRef(c), deadline: c.deadline,
      daysOverdue: daysOverdue(c.deadline, now), assignees: (c.assignees || []).map((a) => assigneeName.get(key(a)) || 'Deleted user')
    }));

  return { byBoard, byPerson, overdueNow, overdueTotal: overdue.length, cardHistoryStart: firstDone ? firstDone.doneAt : null };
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

module.exports = { workContext, personWork, myBoardPeople, deliveryReport, leadFlow };

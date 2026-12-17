// What the monthly reports say. Each builder reads the CRM once and returns a plain snapshot (stored on MonthlyReport.data)
// so a report never changes after it is generated. Rendering is in ./pdf.js.
//
// Employee report: their final leaderboard standing and trend, every KPI's points, their manual updates and the cards
// they completed. Client report: the work on the client's boards (completed, open at month end, due next month) and the
// meetings held. Client reports never contain internal points, ranks or people's names other than the account manager.
const mongoose = require('mongoose');
const KpiPeriodResult = require('../../models/KpiPeriodResult');
const KpiDefinition = require('../../models/KpiDefinition');
const CardCompletion = require('../../models/CardCompletion');
const Card = require('../../models/Card');
const Board = require('../../models/Board');
const Meeting = require('../../models/Meeting');
const TrelloBoardLink = require('../../models/TrelloBoardLink');
const User = require('../../models/User');
const periods = require('../kpi/periods');
const clientKpis = require('../clientKpis');
const { openTrelloCards, trelloCreatedAt } = require('../trello/openCards');

const MAX_EMPLOYEE_CARDS = 15;
const MAX_CLIENT_COMPLETED = 40;
const MAX_CLIENT_LIST = 15;
const key = (id) => String(id);
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : null);

function delivery(completions) {
  const withDeadline = completions.filter((c) => c.onTime !== null && c.onTime !== undefined);
  const onTime = withDeadline.filter((c) => c.onTime).length;
  return { completed: completions.length, withDeadline: withDeadline.length, onTime, onTimeRate: pct(onTime, withDeadline.length) };
}

/**
 * row: the person's row in the frozen standing. history: frozen standings newest first (this month first).
 * jobRoleLabel: the display name of their job role.
 */
async function employeeReportData({ month, row, history, jobRoleLabel, now }) {
  const userId = oid(row.user);
  const totalRanked = (s) => (s.rows || []).filter((r) => r.eligible).length;

  const trend = history.slice(0, 6).map((s) => {
    const r = (s.rows || []).find((x) => key(x.user) === key(row.user));
    return { monthKey: s.monthKey, label: periods.getPeriod('monthly', s.periodStart).label, score: r ? r.score : null, rank: r ? r.rank : null, totalRanked: totalRanked(s) };
  }).reverse();

  const [updates] = await KpiPeriodResult.aggregate([
    { $match: { owner: userId, 'entries.enteredAt': { $gte: month.start, $lt: month.end } } },
    { $unwind: '$entries' },
    { $match: { 'entries.enteredAt': { $gte: month.start, $lt: month.end }, 'entries.enteredBy': userId } },
    { $group: { _id: null, total: { $sum: 1 }, late: { $sum: { $cond: ['$entries.late', 1, 0] } }, kpis: { $addToSet: '$assignment' } } }
  ]);

  const completions = await CardCompletion.find({ assignees: userId, doneAt: { $gte: month.start, $lt: month.end } })
    .sort({ doneAt: -1 }).select('title doneAt onTime').lean();

  // Retrospectives on periods that ended this month or last month: notes are written after a period closes, so last
  // month's notes (written after its report) appear here as a follow-up.
  const prev = periods.shiftPeriod('monthly', month.start, -1);
  const noted = await KpiPeriodResult.find({ owner: userId, 'retrospective.text': { $type: 'string' }, periodEnd: { $gt: prev.start, $lte: month.end } })
    .sort({ periodStart: 1 }).select('definition frequency periodStart status retrospective').lean();
  const defNames = new Map((await KpiDefinition.find({ _id: { $in: noted.map((r) => r.definition) } }).select('name').lean()).map((d) => [key(d._id), d.name]));

  return {
    version: 1,
    month: { key: month.key, label: month.label },
    person: { firstName: row.firstName, lastName: row.lastName, jobRole: jobRoleLabel || null },
    standing: {
      score: row.score, rank: row.rank, eligible: row.eligible, reason: row.reason || null,
      kpisScored: row.kpisScored, kpisTotal: row.kpisTotal, totalRanked: totalRanked(history[0])
    },
    trend,
    kpis: (row.kpis || []).map((k) => ({
      name: k.name, frequency: k.frequency, unit: k.unit, direction: k.direction,
      target: k.target, actual: k.actual, status: k.status, points: k.points, periods: k.periods, periodsScored: k.periodsScored
    })),
    updates: { total: updates ? updates.total : 0, late: updates ? updates.late : 0, kpis: updates ? updates.kpis.length : 0 },
    notes: noted.map((r) => ({
      kpi: defNames.get(key(r.definition)) || 'KPI', period: periods.getPeriod(r.frequency, r.periodStart).label, status: r.status,
      text: r.retrospective.text, at: r.retrospective.at
    })),
    work: {
      ...delivery(completions),
      cards: completions.slice(0, MAX_EMPLOYEE_CARDS).map((c) => ({ title: c.title || 'Untitled card', doneAt: c.doneAt, onTime: c.onTime }))
    },
    rules: { pointsCap: history[0].pointsCap, minScoredKpis: history[0].minScoredKpis },
    generatedAt: now
  };
}

// The client's Trello cards that were open when the month ended: those open now, and those completed since. Like the CRM's
// cards below, only cards created before the month ended.
async function openTrelloAtMonthEnd(clientId, month) {
  const [open, since] = await Promise.all([
    openTrelloCards({ client: clientId }),
    CardCompletion.find({ source: 'trello', client: clientId, doneAt: { $gte: month.end } }).select('title deadline trello').lean()
  ]);
  return [
    ...open,
    ...since.map((c) => ({ title: c.title, boardName: c.trello.boardName, deadline: c.deadline, createdAt: trelloCreatedAt(c.trello.cardId) }))
  ].filter((c) => c.createdAt < month.end);
}

// null when the client had nothing in the month (no boards with work and no meetings): no report is generated.
async function clientReportData({ month, client, now }) {
  const next = periods.shiftPeriod('monthly', month.start, 1);
  const boards = await Board.find({
    client: client._id,
    createdAt: { $lt: month.end },
    $or: [{ archivedAt: null }, { archivedAt: { $gte: month.start } }]
  }).select('name').lean();
  const boardIds = boards.map((b) => b._id);
  const boardName = new Map(boards.map((b) => [key(b._id), b.name]));

  const [completions, openCrm, openTrello, trelloLinks, meetings] = await Promise.all([
    // CRM rows are found by the client's boards; Trello rows carry the client they were completed for
    CardCompletion.find({ $or: [{ board: { $in: boardIds } }, { client: client._id }], doneAt: { $gte: month.start, $lt: month.end } })
      .sort({ doneAt: 1 }).select('title board trello.boardName doneAt onTime').lean(),
    // open at the end of the month: created before it ended, not completed or archived by then
    boardIds.length
      ? Card.find({
        board: { $in: boardIds },
        createdAt: { $lt: month.end },
        $and: [{ $or: [{ doneAt: null }, { doneAt: { $gte: month.end } }] }, { $or: [{ archivedAt: null }, { archivedAt: { $gte: month.end } }] }]
      }).select('title board deadline').lean()
      : [],
    openTrelloAtMonthEnd(client._id, month),
    TrelloBoardLink.find({ client: client._id, active: true, trackedSince: { $lt: month.end } }).select('name').lean(),
    Meeting.find({ client: client._id, status: 'scheduled', startTime: { $gte: month.start, $lt: month.end } }).sort({ startTime: 1 }).select('title startTime').lean()
  ]);
  const open = [...openCrm, ...openTrello];
  const kpis = await clientKpis.forReport(client._id, month);
  if (!completions.length && !open.length && !meetings.length && !kpis.length) return null;

  const nameOfBoard = (c) => boardName.get(key(c.board)) || c.boardName || (c.trello && c.trello.boardName) || '';
  const trelloBoards = [...trelloLinks.map((l) => l.name), ...completions.filter((c) => c.trello).map((c) => c.trello.boardName)];
  const item = (c) => ({ title: c.title || 'Untitled task', board: nameOfBoard(c), deadline: c.deadline || null });
  const overdue = open.filter((c) => c.deadline && c.deadline < month.end).sort((a, b) => a.deadline - b.deadline);
  const dueNext = open.filter((c) => c.deadline && c.deadline >= month.end && c.deadline < next.end).sort((a, b) => a.deadline - b.deadline);
  const manager = client.accountManager ? await User.findById(client.accountManager).select('firstName lastName').lean() : null;

  return {
    version: 1,
    month: { key: month.key, label: month.label },
    nextMonth: { key: next.key, label: next.label },
    client: { name: client.displayName || client.companyName },
    accountManager: personName(manager),
    boards: [...new Set([...boards.map((b) => b.name), ...trelloBoards])].filter(Boolean).sort((a, b) => a.localeCompare(b)),
    delivery: {
      ...delivery(completions),
      tasks: completions.slice(-MAX_CLIENT_COMPLETED).map((c) => ({ title: c.title || 'Untitled task', board: nameOfBoard(c), doneAt: c.doneAt, onTime: c.onTime })),
      more: Math.max(0, completions.length - MAX_CLIENT_COMPLETED)
    },
    open: {
      total: open.length,
      overdue: overdue.length,
      overdueTasks: overdue.slice(0, MAX_CLIENT_LIST).map(item),
      dueNextMonth: dueNext.length,
      dueNextTasks: dueNext.slice(0, MAX_CLIENT_LIST).map(item)
    },
    meetings: meetings.map((m) => ({ title: m.title, startTime: m.startTime })),
    kpis: kpis.map((k) => ({ name: k.name, unit: k.unit, direction: k.direction, period: k.period, target: k.target, actual: k.actual, status: k.status })),
    generatedAt: now
  };
}

module.exports = { employeeReportData, clientReportData };

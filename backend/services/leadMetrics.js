// Lead pipeline metrics: the one place that defines each figure, so the dashboard, the reports and the lead-metrics
// endpoint can never disagree. All amounts are in rupees: a dollar proposal is converted with the exchange-rate
// setting at the moment the report is computed. Everything reads isActive leads only and tolerates legacy stage names.
const mongoose = require('mongoose');
const Lead = require('../models/Lead');
const User = require('../models/User');
const { LEAD_STAGES, OPEN_STAGES, stageExpr, stageQuery } = require('../utils/leadStages');
const { categoryFilter, LEAD_CATEGORIES } = require('../utils/leadCategories');
const { todayKey, daysBetween, istDayRange } = require('../utils/istDate');
const { getUsdToInr } = require('../utils/exchangeRate');

const PROPOSAL_STAGES = ['proposal_sent', 'negotiation'];
const LIST_CAP = 100;

// Rupee value of a lead's proposal inside an aggregation.
const proposalInr = (rate) => ({
  $cond: [
    { $eq: ['$proposal.currency', 'USD'] },
    { $multiply: [{ $ifNull: ['$proposal.amount', 0] }, rate] },
    { $ifNull: ['$proposal.amount', 0] }
  ]
});

// When a Lost lead was closed: lostAt, else its latest "lost" history entry, else the last update.
const lostClosedAt = {
  $ifNull: [
    '$lostAt',
    {
      $ifNull: [
        { $max: { $map: { input: { $filter: { input: { $ifNull: ['$stageHistory', []] }, as: 'h', cond: { $eq: ['$$h.stage', 'lost'] } } }, as: 'h', in: '$$h.changedAt' } } },
        '$updatedAt'
      ]
    }
  ]
};

// Owner and category filters, which apply to every metric.
function baseFilter({ owner, category }) {
  const filter = { isActive: true };
  if (owner === 'unassigned') filter.assignedTo = null;
  else if (owner && mongoose.isValidObjectId(owner)) filter.assignedTo = new mongoose.Types.ObjectId(owner);
  const wanted = category === 'uncategorised' ? 'uncategorized' : category;
  Object.assign(filter, (wanted && categoryFilter(wanted)) || {});
  return filter;
}

// The date range only applies to the closed-deal metrics. from/to are IST date keys, both inclusive.
function rangeOf({ from, to }) {
  const range = {};
  if (from) range.$gte = istDayRange(from).start;
  if (to) range.$lt = istDayRange(to).end;
  return Object.keys(range).length ? range : null;
}

const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : null);

const leadRow = (l, extra = {}) => ({
  id: String(l._id),
  name: l.fullName || l.company,
  company: l.company,
  stage: l.stage,
  owner: l.owner || null,
  proposal: l.proposal && l.proposal.amount ? { amount: l.proposal.amount, currency: l.proposal.currency, date: l.proposal.date } : null,
  nextFollowUpDate: l.nextFollowUpDate || null,
  ...extra
});

async function ownersById(ids) {
  const users = await User.find({ _id: { $in: ids.filter(Boolean) } }).select('firstName lastName');
  return new Map(users.map((u) => [String(u._id), { id: String(u._id), name: personName(u) }]));
}

// Pipeline value: unweighted sum of proposal amounts over Proposal Sent and Negotiation, in rupees.
async function pipelineValue(filter, rate) {
  const rows = await Lead.aggregate([
    { $match: { ...filter, stage: stageQuery(PROPOSAL_STAGES) } },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        inr: { $sum: proposalInr(rate) },
        nativeInr: { $sum: { $cond: [{ $eq: ['$proposal.currency', 'USD'] }, 0, { $ifNull: ['$proposal.amount', 0] }] } },
        nativeUsd: { $sum: { $cond: [{ $eq: ['$proposal.currency', 'USD'] }, { $ifNull: ['$proposal.amount', 0] }, 0] } },
        missing: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$proposal.amount', 0] }, 0] }, 0, 1] } }
      }
    }
  ]);
  const r = rows[0] || { count: 0, inr: 0, nativeInr: 0, nativeUsd: 0, missing: 0 };
  return {
    count: r.count,
    totalInr: Math.round(r.inr * 100) / 100,
    byCurrency: { INR: r.nativeInr, USD: r.nativeUsd },
    rate,
    missingAmount: r.missing
  };
}

// Won and Lost among leads closed in the period; Won by wonDate, Lost by lostAt (see lostClosedAt).
async function closedFigures(filter, range) {
  const wonMatch = { ...filter, stage: 'won', wonDate: range ? range : { $ne: null } };
  const [wonRows, lostRows] = await Promise.all([
    Lead.aggregate([
      { $match: wonMatch },
      { $group: { _id: null, n: { $sum: 1 }, avgMs: { $avg: { $subtract: ['$wonDate', '$createdAt'] } } } }
    ]),
    Lead.aggregate([
      { $match: { ...filter, stage: 'lost' } },
      { $addFields: { closedAt: lostClosedAt } },
      ...(range ? [{ $match: { closedAt: range } }] : []),
      { $count: 'n' }
    ])
  ]);
  const won = wonRows[0] ? wonRows[0].n : 0;
  const lost = lostRows[0] ? lostRows[0].n : 0;
  return {
    conversion: { won, lost, rate: won + lost > 0 ? Math.round((won / (won + lost)) * 10000) / 100 : null },
    avgDaysToClose: { n: won, days: won > 0 ? Math.round((wonRows[0].avgMs / 86400000) * 10) / 10 : null }
  };
}

// Current counts for every stage (Won and Lost included), and open leads per owner split by stage.
async function stageAndOwnerFigures(filter) {
  const [byStage, byOwner] = await Promise.all([
    Lead.aggregate([{ $match: filter }, { $group: { _id: stageExpr('$stage'), n: { $sum: 1 } } }]),
    Lead.aggregate([
      { $match: { ...filter, stage: stageQuery(OPEN_STAGES) } },
      { $group: { _id: { owner: '$assignedTo', stage: stageExpr('$stage') }, n: { $sum: 1 } } }
    ])
  ]);
  const counts = new Map(byStage.map((r) => [r._id, r.n]));
  const stages = LEAD_STAGES.map((s) => ({ stage: s.value, label: s.label, open: s.open, count: counts.get(s.value) || 0 }));

  const rows = new Map();
  byOwner.forEach((r) => {
    const key = r._id.owner ? String(r._id.owner) : 'unassigned';
    if (!rows.has(key)) rows.set(key, { ownerId: key, total: 0, byStage: Object.fromEntries(OPEN_STAGES.map((s) => [s, 0])) });
    const row = rows.get(key);
    row.byStage[r._id.stage] = (row.byStage[r._id.stage] || 0) + r.n;
    row.total += r.n;
  });
  const names = await ownersById([...rows.keys()].filter((k) => k !== 'unassigned'));
  const owners = [...rows.values()]
    .map((r) => ({ owner: r.ownerId === 'unassigned' ? null : names.get(r.ownerId) || { id: r.ownerId, name: 'Former team member' }, total: r.total, byStage: r.byStage }))
    .sort((a, b) => (a.owner === null) - (b.owner === null) || b.total - a.total);
  return { stages, owners };
}

// Open leads whose follow-up date has passed, grouped by owner, oldest first.
async function overdueFigures(filter, now) {
  const today = todayKey(now);
  const leads = await Lead.find({ ...filter, stage: stageQuery(OPEN_STAGES), nextFollowUpDate: { $lt: today, $gt: '' } })
    .sort({ nextFollowUpDate: 1 })
    .select('firstName lastName company entityType stage assignedTo nextFollowUpDate proposal');
  const names = await ownersById([...new Set(leads.map((l) => l.assignedTo && String(l.assignedTo)).filter(Boolean))]);
  const groups = new Map();
  leads.forEach((l) => {
    const key = l.assignedTo ? String(l.assignedTo) : 'unassigned';
    if (!groups.has(key)) groups.set(key, { owner: key === 'unassigned' ? null : names.get(key) || { id: key, name: 'Former team member' }, count: 0, leads: [] });
    const g = groups.get(key);
    g.count += 1;
    if (g.leads.length < LIST_CAP) g.leads.push(leadRow(l, { daysOverdue: daysBetween(l.nextFollowUpDate, today) }));
  });
  return { count: leads.length, byOwner: [...groups.values()].sort((a, b) => b.count - a.count) };
}

async function proposalsPending(filter) {
  const leads = await Lead.find({ ...filter, stage: stageQuery(PROPOSAL_STAGES) })
    .sort({ 'proposal.date': -1 })
    .select('firstName lastName company entityType stage assignedTo nextFollowUpDate proposal');
  const names = await ownersById([...new Set(leads.map((l) => l.assignedTo && String(l.assignedTo)).filter(Boolean))]);
  const stageNorm = (s) => (s === 'proposal' ? 'proposal_sent' : s);
  return {
    count: leads.length,
    leads: leads.slice(0, LIST_CAP).map((l) => leadRow(l, { stage: stageNorm(l.stage), owner: l.assignedTo ? names.get(String(l.assignedTo)) || null : null }))
  };
}

// Every metric for the lead pipeline view.
async function leadMetrics({ from, to, owner, category } = {}, now = new Date()) {
  const filter = baseFilter({ owner, category });
  const rate = await getUsdToInr();
  const [stageOwner, pending, value, overdue, closed] = await Promise.all([
    stageAndOwnerFigures(filter),
    proposalsPending(filter),
    pipelineValue(filter, rate),
    overdueFigures(filter, now),
    closedFigures(filter, rangeOf({ from, to }))
  ]);
  return {
    filters: { from: from || null, to: to || null, owner: owner || null, category: category || null },
    generatedAt: now,
    stages: stageOwner.stages,
    owners: stageOwner.owners,
    proposalsPending: pending,
    pipelineValue: value,
    overdueFollowUps: overdue,
    conversion: closed.conversion,
    avgDaysToClose: closed.avgDaysToClose
  };
}

module.exports = { leadMetrics, baseFilter, rangeOf, pipelineValue, closedFigures, stageAndOwnerFigures, proposalInr, PROPOSAL_STAGES, LEAD_CATEGORIES };

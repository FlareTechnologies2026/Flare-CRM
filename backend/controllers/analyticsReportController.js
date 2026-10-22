// Reports: how did we do in a period, and how is it changing. Everything KPI-related is built from the view models
// returned by results.listForPeriods(), so it matches the KPI pages exactly. No scores, no rankings.
const KpiDefinition = require('../models/KpiDefinition');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { parseDate, parseFrequency, parseObjectId, clampInt } = require('../utils/analyticsParams');
const { toCSV } = require('../utils/helpers');
const periodsSvc = require('../services/kpi/periods');
const results = require('../services/kpi/results');
const { STATUS_LABELS } = require('../services/kpi/buckets');
const kpiAgg = require('../services/analytics/kpi');
const work = require('../services/analytics/work');
const { activePeople, personName } = require('../services/analytics/people');

const key = (id) => String(id);
const periodView = (p, now) => ({ start: p.start, end: p.end, key: p.key, label: p.label, live: kpiAgg.isLive(p, now) });

// The default for a review is the last CLOSED period, so the numbers are final rather than a moving target.
const defaultReviewDate = (frequency, now) => periodsSvc.shiftPeriod(frequency, now, -1).start;

// KPI reports need permission to see everyone's KPIs, on top of reports.view
exports.requireKpiViewAll = (req, res, next) => {
  if (!results.canViewAll(req.user)) return next(new AppError("You need permission to view everyone's KPIs.", 403));
  next();
};

const definitionOptions = async (frequency) => {
  const defs = await KpiDefinition.find({ isArchived: false, frequency }).select('name unit jobRole').sort({ name: 1 }).lean();
  return defs.map((d) => ({ _id: d._id, name: d.name, unit: d.unit, jobRole: d.jobRole || null }));
};

// ---------------------------------------------------------------------------------------------
// KPI review
// ---------------------------------------------------------------------------------------------
async function buildReview(req) {
  const now = new Date();
  const frequency = parseFrequency(req.query.frequency, 'monthly');
  const date = req.query.date ? parseDate(req.query.date) : defaultReviewDate(frequency, now);
  const ownerId = parseObjectId(req.query.owner, 'person');
  const definitionId = parseObjectId(req.query.definition, 'KPI');
  const statusFilter = req.query.status || 'all';

  const period = periodsSvc.getPeriod(frequency, date);
  const previousPeriod = periodsSvc.shiftPeriod(frequency, period.start, -1);

  const people = await activePeople({ jobRole: req.query.jobRole || null, ownerId });
  const ownerIds = people.map((u) => u._id);
  const owners = new Map(people.map((u) => [key(u._id), u]));

  // one ranged read covers both the period and the one before it
  const [ranged, available, historyStart] = await Promise.all([
    results.listForPeriods({ ownerIds, frequency, periodStarts: [period.start, previousPeriod.start], viewer: req.user, now, definitionId, owners }),
    definitionOptions(frequency),
    results.historyStart(frequency)
  ]);
  const startMs = period.start.getTime();
  const current = { rows: ranged.rows.filter((r) => new Date(r.period.start).getTime() === startMs) };
  const previous = { rows: ranged.rows.filter((r) => new Date(r.period.start).getTime() !== startMs) };

  const rows = current.rows.slice().sort(results.byAttention);
  const cmp = kpiAgg.compare(rows, previous.rows);
  const cmpById = new Map(cmp.items.map((i) => [i.assignmentId, i]));

  // summary and group aggregates describe everything; the status filter only narrows the person rows
  const groups = kpiAgg.aggregateByDefinition(rows).map((g) => {
    const groupRows = rows.filter((r) => key(r.definition._id) === key(g.definition._id))
      .filter((r) => statusFilter === 'all' || r.bucket === statusFilter);
    return { ...g, rows: groupRows.map((row) => ({ row, comparison: cmpById.get(row.assignmentId) })) };
  }).filter((g) => g.rows.length > 0)
    .sort((a, b) => a.definition.name.localeCompare(b.definition.name));

  return {
    frequency, period: periodView(period, now), previousPeriod: periodView(previousPeriod, now), live: kpiAgg.isLive(period, now),
    historyStart, generatedAt: now, summary: kpiAgg.summarise(rows), previousSummary: kpiAgg.summarise(previous.rows),
    change: cmp.totals, groups, availableDefinitions: available
  };
}

exports.getKpiReview = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await buildReview(req) });
});

// A spreadsheet treats a cell starting with = + - @ as a formula; prefix such text so a KPI or person name can't run
const safeText = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

exports.getKpiReviewCsv = asyncHandler(async (req, res) => {
  const data = await buildReview(req);
  const lines = [];
  for (const g of data.groups) {
    for (const { row, comparison } of g.rows) {
      const change = comparison && comparison.deltaPp != null ? `${comparison.deltaPp > 0 ? '+' : ''}${comparison.deltaPp} pp`
        : comparison && comparison.deltaAbs != null ? `${comparison.deltaAbs > 0 ? '+' : ''}${comparison.deltaAbs}` : '';
      lines.push({
        period: data.period.label,
        person: safeText(row.owner ? personName(row.owner) : 'Deleted user'),
        jobRole: row.owner && row.owner.jobRole ? row.owner.jobRole : '',
        kpi: safeText(row.definition.name),
        unit: row.definition.unit,
        target: row.target == null ? '' : row.target,
        actual: row.actual == null ? '' : row.actual,
        status: STATUS_LABELS[row.status] || row.status,
        prevTarget: comparison && comparison.prev && comparison.prev.target != null ? comparison.prev.target : '',
        prevActual: comparison && comparison.prev && comparison.prev.actual != null ? comparison.prev.actual : '',
        prevStatus: comparison && comparison.prev ? (STATUS_LABELS[comparison.prev.status] || comparison.prev.status) : '',
        change
      });
    }
  }
  const csv = toCSV(lines, [
    { label: 'Period', key: 'period' }, { label: 'Person', key: 'person' }, { label: 'Job role', key: 'jobRole' },
    { label: 'KPI', key: 'kpi' }, { label: 'Unit', key: 'unit' }, { label: 'Target', key: 'target' }, { label: 'Actual', key: 'actual' },
    { label: 'Status', key: 'status' }, { label: 'Previous target', key: 'prevTarget' }, { label: 'Previous actual', key: 'prevActual' },
    { label: 'Previous status', key: 'prevStatus' }, { label: 'Change', key: 'change' }
  ]);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=kpi-review_${data.period.key}.csv`);
  res.send(csv);
});

// ---------------------------------------------------------------------------------------------
// KPI trends
// ---------------------------------------------------------------------------------------------
exports.getKpiTrends = asyncHandler(async (req, res) => {
  const now = new Date();
  const frequency = parseFrequency(req.query.frequency, 'monthly');
  const date = parseDate(req.query.date);
  const count = clampInt(req.query.periods, 6, 2, 12);
  const ownerId = parseObjectId(req.query.owner, 'person');
  let definitionId = parseObjectId(req.query.definition, 'KPI');

  const available = await definitionOptions(frequency);
  const defaulted = !definitionId && !ownerId;
  if (defaulted) definitionId = available.length ? key(available[0]._id) : null;
  const periods = periodsSvc.listPeriods(frequency, date, count).reverse(); // oldest -> newest

  if (!definitionId && !ownerId) {
    return res.json({ success: true, data: { frequency, periods: periods.map((p) => periodView(p, now)), generatedAt: now, historyStart: await results.historyStart(frequency), applied: { definition: null, owner: null, defaulted: true }, availableDefinitions: [], perPeriod: [], grid: { periods: [], rows: [] } } });
  }

  const people = await activePeople({ jobRole: req.query.jobRole || null, ownerId });
  const ownerIds = people.map((u) => u._id);
  const owners = new Map(people.map((u) => [key(u._id), u]));
  const [ranged, historyStart] = await Promise.all([
    results.listForPeriods({ ownerIds, frequency, periodStarts: periods.map((p) => p.start), viewer: req.user, now, definitionId, owners }),
    results.historyStart(frequency)
  ]);

  const byStart = new Map();
  for (const r of ranged.rows) {
    const ms = new Date(r.period.start).getTime();
    if (!byStart.has(ms)) byStart.set(ms, []);
    byStart.get(ms).push(r);
  }

  const perPeriod = periods.map((p) => {
    const rows = byStart.get(new Date(p.start).getTime()) || [];
    return { period: periodView(p, now), summary: kpiAgg.summarise(rows), aggregate: definitionId ? (kpiAgg.aggregateByDefinition(rows)[0] || null) : null };
  });

  const axis = definitionId ? 'owner' : 'definition';
  const seen = new Map();
  for (const r of ranged.rows) {
    if (axis === 'owner') { if (r.owner && r.owner._id) seen.set(key(r.owner._id), personName(r.owner)); }
    else seen.set(key(r.definition._id), r.definition.name);
  }
  const axisItems = [...seen.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  const grid = kpiAgg.trendGrid({ periods, rowsByPeriodStart: byStart, axis, historyStart, axisItems });

  res.json({
    success: true,
    data: { frequency, generatedAt: now, historyStart, applied: { definition: definitionId, owner: ownerId, defaulted }, availableDefinitions: available, perPeriod, grid }
  });
});

// ---------------------------------------------------------------------------------------------
// Update completeness (manual KPIs)
// ---------------------------------------------------------------------------------------------
exports.getKpiCompleteness = asyncHandler(async (req, res) => {
  const now = new Date();
  const frequency = parseFrequency(req.query.frequency, 'monthly');
  const date = parseDate(req.query.date);
  const count = clampInt(req.query.periods, 3, 1, 12);
  const periods = periodsSvc.listPeriods(frequency, date, count).reverse();

  const people = await activePeople({ jobRole: req.query.jobRole || null });
  const owners = new Map(people.map((u) => [key(u._id), u]));
  const [ranged, historyStart] = await Promise.all([
    results.listForPeriods({ ownerIds: people.map((u) => u._id), frequency, periodStarts: periods.map((p) => p.start), viewer: req.user, now, owners, includeEntries: true }),
    results.historyStart(frequency)
  ]);

  const manualRows = ranged.rows.filter((r) => r.definition.source === 'manual');
  const defsById = new Map(manualRows.map((r) => [key(r.definition._id), r.definition]));
  const staleIds = new Set(manualRows.filter((r) => r.stale).map((r) => r.id));
  const storedDocs = [...ranged.stored.values()].filter((d) => defsById.has(key(d.definition)));
  const { cells, overall } = kpiAgg.completeness(storedDocs, defsById, staleIds);

  const byOwner = new Map();
  for (const c of cells) {
    if (!byOwner.has(c.ownerId)) byOwner.set(c.ownerId, new Map());
    byOwner.get(c.ownerId).set(new Date(c.periodStart).getTime(), c);
  }
  const rows = people.filter((u) => byOwner.has(key(u._id))).map((u) => ({
    owner: { _id: u._id, firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole || null },
    cells: periods.map((p) => {
      const c = byOwner.get(key(u._id)).get(new Date(p.start).getTime());
      return { periodKey: p.key, onTime: c ? c.onTime : 0, late: c ? c.late : 0, notReported: c ? c.notReported : 0, pending: c ? c.pending : 0, stale: c ? c.stale : 0 };
    })
  }));

  res.json({ success: true, data: { frequency, periods: periods.map((p) => periodView(p, now)), generatedAt: now, historyStart, rows, summary: overall } });
});

// ---------------------------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------------------------
exports.getDelivery = asyncHandler(async (req, res) => {
  const now = new Date();
  const frequency = parseFrequency(req.query.frequency, 'monthly');
  const period = periodsSvc.getPeriod(frequency, parseDate(req.query.date));
  const boardId = parseObjectId(req.query.board, 'board');
  const ownerId = parseObjectId(req.query.owner, 'person');

  // an owner who isn't an active team member gets an empty report, not their data
  if (ownerId && !(await activePeople({ ownerId })).length) {
    return res.json({ success: true, data: { period: periodView(period, now), generatedAt: now, byBoard: [], byPerson: [], overdueNow: [], overdueTotal: 0, cardHistoryStart: null } });
  }
  const report = await work.deliveryReport({ period, boardId, ownerId, now });
  res.json({ success: true, data: { period: periodView(period, now), generatedAt: now, ...report } });
});

// ---------------------------------------------------------------------------------------------
// Lead flow
// ---------------------------------------------------------------------------------------------
exports.getLeadFlow = asyncHandler(async (req, res) => {
  const now = new Date();
  const frequency = parseFrequency(req.query.frequency, 'monthly');
  const period = periodsSvc.getPeriod(frequency, parseDate(req.query.date));
  const previousPeriod = periodsSvc.shiftPeriod(frequency, period.start, -1);
  const flow = await work.leadFlow({ period, previousPeriod });
  res.json({ success: true, data: { period: periodView(period, now), previousPeriod: periodView(previousPeriod, now), generatedAt: now, ...flow } });
});

// Lead pipeline metrics for the Reports page: stages, owners, proposals, pipeline value in rupees, overdue follow-ups,
// conversion and average days to close. Definitions live in services/leadMetrics.js.
exports.getLeadMetrics = asyncHandler(async (req, res) => {
  const { from, to, owner, category } = req.query;
  res.json({ success: true, data: await require('../services/leadMetrics').leadMetrics({ from, to, owner, category }) });
});

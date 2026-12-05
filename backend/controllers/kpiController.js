const { asyncHandler, AppError } = require('../middleware/errorHandler');
const User = require('../models/User');
const jobRolesService = require('../services/jobRoles');
const periods = require('../services/kpi/periods');
const { TOO_EARLY_FRACTION, STALE_DAYS, LATE_ENTRY_GRACE_DAYS } = require('../services/kpi/status');
const { publicCatalogue } = require('../services/kpi/metrics');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const assignments = require('../services/kpi/assignments');
const leaderboard = require('../services/kpi/leaderboard');
const reviewFlags = require('../services/kpi/reviewFlags');
const monthlyReports = require('../services/monthlyReports');
const retrospectives = require('../services/kpi/retrospectives');
const kpiEvents = require('../services/kpi/events');

const { parseDate, parseFrequency } = require('../utils/analyticsParams');

const DAY_MS = 24 * 60 * 60 * 1000;
const key = (id) => String(id);

// Status grouping lives in services/kpi/buckets.js; resolve() puts `bucket` and `severity` on every row.

// "Day 11 of 31" for the period containing `now`
function dayProgress(period, now) {
  const total = Math.round((period.end - period.start) / DAY_MS);
  const isCurrent = period.start <= now && now < period.end;
  return { isCurrent, total, day: isCurrent ? Math.min(total, Math.floor((now - period.start) / DAY_MS) + 1) : null };
}

// @route GET /api/kpis/meta
exports.getMeta = asyncHandler(async (req, res) => {
  const jobRoles = (await jobRolesService.listJobRoles()).map((r) => ({ key: r.key, label: r.label }));
  res.json({
    success: true,
    data: {
      jobRoles,
      metrics: publicCatalogue(),
      units: ['count', 'percent', 'currency', 'hours', 'number'],
      frequencies: periods.FREQUENCIES,
      constants: { defaultTolerancePct: 10, tooEarlyFraction: TOO_EARLY_FRACTION, staleDays: STALE_DAYS, lateEntryGraceDays: LATE_ENTRY_GRACE_DAYS }
    }
  });
});

// @desc    The signed-in user's own KPIs for the period containing `date`
// @route   GET /api/kpis/my?frequency=&date=
exports.getMy = asyncHandler(async (req, res) => {
  const now = new Date();
  const frequency = parseFrequency(req.query.frequency);
  const date = parseDate(req.query.date);
  const { rows, periods: byFrequency } = await results.listForOwners({ ownerIds: [req.user._id], frequency, date, now, viewer: req.user });

  const counts = { needsUpdate: 0, offTrack: 0, atRisk: 0, onTrack: 0, other: 0 };
  for (const r of rows) {
    if (r.canEdit && r.definition.source === 'manual' && (r.status === 'no_data' || r.status === 'not_reported' || r.stale)) counts.needsUpdate += 1;
    if (r.severity === 'bad') counts.offTrack += 1;
    else if (r.severity === 'band') counts.atRisk += 1;
    else if (r.bucket === 'good') counts.onTrack += 1;
    else counts.other += 1;
  }
  const period = frequency ? byFrequency[frequency] : null;
  res.json({ success: true, data: { rows, counts, periods: byFrequency, progress: period ? dayProgress(period, now) : null, hasJobRole: Boolean(req.user.jobRole), now } });
});

// @desc    Everyone's results for one frequency and period (the Team tab)
// @route   GET /api/kpis/results?frequency=&date=&jobRole=&owner=&definition=&status=
exports.getResults = asyncHandler(async (req, res) => {
  const now = new Date();
  const viewAll = results.canViewAll(req.user);
  const self = req.query.owner && key(req.query.owner) === key(req.user._id);
  if (!viewAll && !self) throw new AppError('You do not have permission to view other people’s KPIs.', 403);

  const frequency = parseFrequency(req.query.frequency, 'monthly');
  const date = parseDate(req.query.date);

  const userFilter = { isActive: true, isServiceAccount: { $ne: true } };
  if (req.query.jobRole) userFilter.jobRole = req.query.jobRole;
  if (req.query.owner) userFilter._id = req.query.owner;
  const people = await User.find(userFilter).select('firstName lastName jobRole').lean();
  const ownerIds = people.map((u) => u._id);

  const { rows: all, periods: byFrequency } = ownerIds.length
    ? await results.listForOwners({ ownerIds, frequency, date, now, viewer: req.user, definitionId: req.query.definition || null, owners: new Map(people.map((u) => [key(u._id), u])) })
    : { rows: [], periods: { [frequency]: periods.getPeriod(frequency, date) } };

  const summary = {
    active: all.length,
    good: all.filter((r) => r.bucket === 'good').length,
    attention: all.filter((r) => r.bucket === 'below').length,
    awaiting: all.filter((r) => r.bucket === 'awaiting').length
  };

  const status = req.query.status;
  let rows = all;
  if (status === 'attention') rows = all.filter((r) => r.bucket === 'below');
  else if (status === 'awaiting') rows = all.filter((r) => r.bucket === 'awaiting');
  else if (status && status !== 'all') rows = all.filter((r) => r.status === status);

  const period = byFrequency[frequency];
  res.json({ success: true, data: { rows, summary, period, progress: dayProgress(period, now) } });
});

// @route GET /api/kpis/assignments/:id?history=12&period=
exports.getAssignment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await results.assignmentDetail(req.user, req.params.id, { history: req.query.history, period: req.query.period }) });
});

// @route POST /api/kpis/assignments/:id/entries
exports.addEntry = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await results.addEntry(req.user, req.params.id, req.body) });
});

// @desc    The monthly leaderboard: top 10 + own row for everyone, the full list for kpis.view_all (decided in the service)
// @route   GET /api/kpis/leaderboard?month=YYYY-MM
exports.getLeaderboard = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await leaderboard.getLeaderboard(req.user, req.query.month || null) });
});

// @route GET /api/kpis/my-reports
exports.listMyReports = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await monthlyReports.myReports(req.user) });
});

// @route GET /api/kpis/my-reports/:id/pdf
exports.myReportPdf = asyncHandler(async (req, res) => {
  const { buffer, filename } = await monthlyReports.pdfFor(req.user, req.params.id, { own: true });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
  res.send(buffer);
});

// @route PUT /api/kpis/results/:id/retrospective   { text }
exports.setRetrospective = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await retrospectives.setRetrospective(req.user, req.params.id, req.body) });
});

// @route GET /api/kpis/events?definition=&from=&to=
exports.listEvents = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await kpiEvents.list({ definitionId: req.query.definition || null, from: req.query.from || null, to: req.query.to || null }) });
});

// @route POST /api/kpis/events   (kpis.manage)
exports.createEvent = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await kpiEvents.create(req.user, req.body) });
});

// @route DELETE /api/kpis/events/:id   (kpis.manage)
exports.deleteEvent = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await kpiEvents.remove(req.user, req.params.id) });
});

// ---- raise / promotion review flags (kpis.review) ----
// @route GET /api/kpis/review-flags?status=pending|decided|all
exports.listReviewFlags = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await reviewFlags.list({ status: req.query.status || 'pending' }) });
});

// @route PUT /api/kpis/review-flags/:id   { decision: approved|declined|deferred, note }
exports.decideReviewFlag = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await reviewFlags.decide(req.user, req.params.id, req.body) });
});

// ---- library (kpis.manage) ----
exports.listDefinitions = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await definitions.list({ jobRole: req.query.jobRole, archived: req.query.archived }) });
});

exports.createDefinition = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await definitions.create(req.user, req.body) });
});

exports.updateDefinition = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await definitions.update(req.user, req.params.id, req.body) });
});

exports.archiveDefinition = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await definitions.archive(req.user, req.params.id) });
});

exports.unarchiveDefinition = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await definitions.unarchive(req.user, req.params.id) });
});

exports.deleteDefinition = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await definitions.remove(req.user, req.params.id) });
});

exports.listDefinitionAssignments = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await definitions.listAssignments(req.user, req.params.id) });
});

exports.addAssignment = asyncHandler(async (req, res) => {
  const a = await assignments.addIndividual(req.user, req.params.id, req.body.owner, req.body.target);
  res.status(201).json({ success: true, data: a });
});

exports.updateAssignment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await assignments.setTarget(req.user, req.params.id, req.body.target) });
});

exports.endAssignment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await assignments.endAssignment(req.user, req.params.id) });
});

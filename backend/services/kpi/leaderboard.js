// The monthly KPI leaderboard. Reads the KPI engine (results.listForPeriods -> resolve) and never recalculates a KPI
// value itself, so a person's points always match their KPI pages. Points, scores and ranks come from ./points.js.
//
// A month counts: its monthly results, the weekly results whose week ENDS in it, and a quarterly result in the month its
// quarter ends, so every period counted is complete when the month is. The current month is live; a finished month is
// provisional until the monthly job freezes it (freezeMonth, 02:00 IST on the 1st), then it is final. Values entered
// late for that month (owners may for LATE_ENTRY_GRACE_DAYS) or corrected later change the KPI pages, not the freeze.
const KpiMonthlyStanding = require('../../models/KpiMonthlyStanding');
const KpiPeriodResult = require('../../models/KpiPeriodResult');
const User = require('../../models/User');
const { AppError } = require('../../middleware/errorHandler');
const periods = require('./periods');
const results = require('./results');
const { POINTS_CAP, MIN_SCORED_KPIS, TOP_N, personScore, rank } = require('./points');

const DAY_MS = 24 * 60 * 60 * 1000;
// Days after a month ends before it is frozen and its reports are generated. 0 = on the 1st. Set it to
// LATE_ENTRY_GRACE_DAYS (7, services/kpi/status.js) to wait until late updates for the month are closed instead.
const FREEZE_AFTER_DAYS = 0;
const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;
const key = (id) => String(id);

function parseMonth(monthKey) {
  const m = MONTH_KEY.exec(String(monthKey || ''));
  if (!m) throw new AppError('Choose a valid month (YYYY-MM).', 400);
  return periods.getPeriod('monthly', new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15)));
}

const freezesAt = (month) => new Date(month.end.getTime() + FREEZE_AFTER_DAYS * DAY_MS);

// The period starts counted in `month`, per frequency (only periods that have started by `now`). A week belongs to the
// month it ends in (its last day), so each week counts exactly once and is finished by the time its month is.
function periodStartsFor(month, now) {
  const weekly = [];
  let w = periods.getPeriod('weekly', month.start); // the week the month starts in: it ends after month.start
  while (w.end <= month.end && w.start <= now) {
    weekly.push(w.start);
    w = periods.shiftPeriod('weekly', w.start, 1);
  }
  const q = periods.getPeriod('quarterly', month.start);
  return {
    monthly: month.start <= now ? [month.start] : [],
    weekly,
    quarterly: q.end.getTime() === month.end.getTime() && q.start <= now ? [q.start] : []
  };
}

// Everyone's month, scored and ranked (see points.rank). Active, non-service people with at least one result.
async function computeStandings(month, now = new Date()) {
  const people = await User.find({ isActive: true, isServiceAccount: { $ne: true } }).select('firstName lastName jobRole').lean();
  if (!people.length) return [];
  const ownerIds = people.map((u) => u._id);
  const owners = new Map(people.map((u) => [key(u._id), u]));
  const starts = periodStartsFor(month, now);

  const rows = [];
  for (const frequency of periods.FREQUENCIES) {
    if (!starts[frequency].length) continue;
    const { rows: r } = await results.listForPeriods({ ownerIds, frequency, periodStarts: starts[frequency], viewer: null, now, owners });
    rows.push(...r);
  }

  const byOwner = new Map();
  for (const r of rows) {
    if (!r.owner || !r.owner._id) continue;
    const k = key(r.owner._id);
    if (!byOwner.has(k)) byOwner.set(k, []);
    byOwner.get(k).push(r);
  }
  const scored = [...byOwner.entries()].map(([id, list]) => {
    const u = owners.get(id);
    return { user: id, firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole || null, ...personScore(list) };
  });
  return rank(scored);
}

// API / stored shapes
const view = (p) => ({
  user: key(p.user), firstName: p.firstName, lastName: p.lastName, jobRole: p.jobRole || null,
  score: p.score == null ? null : p.score, kpisScored: p.kpisScored || 0, kpisTotal: p.kpisTotal || 0,
  rank: p.rank == null ? null : p.rank, eligible: Boolean(p.eligible), reason: p.reason || null,
  kpis: (p.kpis || []).map((k) => ({
    assignment: key(k.assignment), definition: key(k.definition), name: k.name, unit: k.unit, direction: k.direction, frequency: k.frequency,
    points: k.points == null ? null : k.points, periodsScored: k.periodsScored || 0, periods: k.periods || 0,
    status: k.status || null, actual: k.actual == null ? null : k.actual, target: k.target == null ? null : k.target
  }))
});
// What an employee may see of someone else: no KPI breakdown
const summaryOnly = (p) => ({
  user: p.user, firstName: p.firstName, lastName: p.lastName, jobRole: p.jobRole, score: p.score, rank: p.rank,
  kpisScored: p.kpisScored, kpisTotal: p.kpisTotal, eligible: p.eligible
});

// Freeze a finished month. Idempotent: the unique monthKey means a second call (or a concurrent one) returns the
// standing that already exists and changes nothing.
async function freezeMonth(month, now = new Date()) {
  if (now < month.end) throw new Error(`Refusing to freeze ${month.key} before it has ended`);
  const existing = await KpiMonthlyStanding.findOne({ monthKey: month.key }).lean();
  if (existing) return { standing: existing, created: false };
  const rows = (await computeStandings(month, now)).map(view);
  try {
    const doc = await KpiMonthlyStanding.create({
      monthKey: month.key, periodStart: month.start, periodEnd: month.end, frozenAt: now,
      minScoredKpis: MIN_SCORED_KPIS, pointsCap: POINTS_CAP, rows
    });
    return { standing: doc.toObject(), created: true };
  } catch (err) {
    if (err && err.code === 11000) return { standing: await KpiMonthlyStanding.findOne({ monthKey: month.key }).lean(), created: false };
    throw err;
  }
}

// Months a viewer can pick: from the first month with KPI results (or this month) up to this one, newest first, max 12
async function monthOptions(now) {
  const first = await KpiPeriodResult.findOne({}).sort({ periodStart: 1 }).select('periodStart').lean();
  const firstStart = first ? periods.getPeriod('monthly', first.periodStart).start : periods.getPeriod('monthly', now).start;
  return periods.listPeriods('monthly', now, 12).filter((p) => p.start >= firstStart).map((p) => ({ key: p.key, label: p.label }));
}

/**
 * The leaderboard as `viewer` may see it. Everyone: the top TOP_N ranked people (ties included) and their own row with
 * its KPI breakdown. kpis.view_all / kpis.manage / superadmin: everyone, ranked and unranked, with breakdowns.
 */
async function getLeaderboard(viewer, monthKey = null, now = new Date()) {
  const month = monthKey ? parseMonth(monthKey) : periods.getPeriod('monthly', now);
  if (month.start > now) throw new AppError("That month hasn't started yet.", 400);

  const frozen = await KpiMonthlyStanding.findOne({ monthKey: month.key }).lean();
  const all = frozen ? frozen.rows.map(view) : (await computeStandings(month, now)).map(view);
  const state = frozen ? 'final' : now < month.end ? 'live' : 'provisional';

  const full = results.canViewAll(viewer);
  const self = key(viewer._id);
  const ranked = all.filter((p) => p.eligible);
  const visible = full ? ranked : ranked.filter((p) => p.rank <= TOP_N);

  return {
    month: { key: month.key, label: month.label, start: month.start, end: month.end },
    state,
    frozenAt: frozen ? frozen.frozenAt : null,
    finalFrom: frozen ? null : freezesAt(month),
    computedAt: frozen ? frozen.frozenAt : now,
    rows: visible.map((p) => (full || p.user === self ? p : summaryOnly(p))),
    unranked: full ? all.filter((p) => !p.eligible) : [],
    me: all.find((p) => p.user === self) || null,
    totalRanked: ranked.length,
    canViewAll: Boolean(full),
    rules: { pointsCap: frozen ? frozen.pointsCap : POINTS_CAP, minScoredKpis: frozen ? frozen.minScoredKpis : MIN_SCORED_KPIS, topN: TOP_N },
    months: await monthOptions(now)
  };
}

module.exports = { FREEZE_AFTER_DAYS, parseMonth, freezesAt, periodStartsFor, computeStandings, freezeMonth, getLeaderboard };

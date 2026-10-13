// Team: who needs attention now and why. Every KPI number comes from results.resolve() (through listForOwners /
// listForPeriods), so it is identical to what the KPI pages show. Work context (cards, boards, leave) comes from
// services/analytics/work.js. KPI data is returned only to viewers allowed to see everyone's KPIs.
const User = require('../models/User');
const Role = require('../models/Role');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { parseDate, parseFrequency, parseObjectId, clampInt } = require('../utils/analyticsParams');
const periodsSvc = require('../services/kpi/periods');
const results = require('../services/kpi/results');
const kpiAgg = require('../services/analytics/kpi');
const work = require('../services/analytics/work');
const { activePeople, personName, escapeRegex } = require('../services/analytics/people');

const key = (id) => String(id);
const NOT_IN_TEAM = "This person isn't in the active team.";
const MAX_MEMBERS = 500;

const periodView = (p, now) => ({ start: p.start, end: p.end, key: p.key, label: p.label, live: kpiAgg.isLive(p, now) });

// The (mode, frequency, date) the Team pages work with. mode 'now' = each KPI in its own current period.
function parseMode(query) {
  const mode = query.mode === 'period' ? 'period' : 'now';
  const frequency = parseFrequency(query.frequency);
  if (mode === 'period' && !frequency) throw new AppError('Choose a frequency.', 400);
  return { mode, frequency: mode === 'period' ? frequency : null, date: parseDate(query.date) };
}

// ---------------------------------------------------------------------------------------------
// GET /api/team/overview
// ---------------------------------------------------------------------------------------------
exports.getOverview = asyncHandler(async (req, res) => {
  const now = new Date();
  const { mode, frequency, date } = parseMode(req.query);
  const jobRole = req.query.jobRole || null;
  const statusFilter = req.query.status || 'all';

  // who is in scope (a convenience filter: there is no reporting line, so this is not access control)
  const mine = await work.myBoardPeople(req.user._id);
  const requested = req.query.scope === 'my_projects' ? 'my_boards' : req.query.scope; // old name kept for saved links
  const applied = requested || (mine.available ? 'my_boards' : 'all');
  const scope = { available: mine.available, applied };

  const people = applied === 'my_boards' && !mine.available
    ? []
    : await activePeople({ jobRole, q: req.query.q, ids: applied === 'my_boards' ? [...mine.ids] : null });
  const ownerIds = people.map((u) => u._id);

  const kpiAccess = results.canViewAll(req.user);
  const [kpi, context] = await Promise.all([
    kpiAccess && ownerIds.length
      ? results.listForOwners({ ownerIds, frequency, date, now, viewer: req.user, owners: new Map(people.map((u) => [key(u._id), u])) })
      : Promise.resolve({ rows: [], periods: {} }),
    work.workContext(ownerIds, now)
  ]);

  const rowsByOwner = new Map();
  for (const r of kpi.rows) {
    const id = r.owner && r.owner._id ? key(r.owner._id) : null;
    if (!id) continue;
    if (!rowsByOwner.has(id)) rowsByOwner.set(id, []);
    rowsByOwner.get(id).push(r);
  }

  let cards = people.map((u) => {
    const rows = rowsByOwner.get(key(u._id)) || [];
    let kpiView = null;
    if (kpiAccess) {
      const counts = kpiAgg.summarise(rows);
      const flagged = rows.filter((r) => ['below', 'awaiting', 'unavailable'].includes(r.bucket) || r.stale);
      const manualUpdates = rows.filter((r) => r.definition.source === 'manual' && r.lastUpdatedAt).map((r) => new Date(r.lastUpdatedAt).getTime());
      kpiView = {
        counts,
        attention: flagged.slice(0, 2).map((r) => ({ assignmentId: r.assignmentId, name: r.definition.name, status: r.status, bucket: r.bucket, severity: r.severity, stale: r.stale })),
        attentionTotal: flagged.length,
        lastUpdateAt: manualUpdates.length ? new Date(Math.max(...manualUpdates)) : null
      };
    }
    return {
      user: { _id: u._id, firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole || null, role: u.role },
      kpi: kpiView,
      work: context.get(key(u._id)) || { openCards: 0, overdueCards: 0, activeBoards: 0 }
    };
  });

  // the summary describes everyone in scope, before the status filter narrows the table
  const summary = {
    people: cards.length,
    kpis: kpiAccess ? kpiAgg.summarise(kpi.rows) : null,
    attentionPeople: cards.filter((c) => c.kpi && c.kpi.counts.below > 0).length,
    awaitingPeople: cards.filter((c) => c.kpi && (c.kpi.counts.awaiting > 0 || c.kpi.counts.stale > 0)).length
  };

  if (kpiAccess && statusFilter === 'attention') cards = cards.filter((c) => c.kpi.counts.below > 0);
  else if (kpiAccess && statusFilter === 'awaiting') cards = cards.filter((c) => c.kpi.counts.awaiting > 0 || c.kpi.counts.stale > 0);

  // people who need attention first (a result well below target, then slightly below, then missing data), then by name
  const rank = (c) => {
    if (!c.kpi) return 3;
    if (c.kpi.counts.bad > 0) return 0;
    if (c.kpi.counts.band > 0) return 1;
    if (c.kpi.counts.awaiting > 0 || c.kpi.counts.unavailable > 0) return 2;
    return 3;
  };
  cards.sort((a, b) => rank(a) - rank(b) || personName(a.user).localeCompare(personName(b.user)));

  const periods = mode === 'period' ? { [frequency]: periodView(periodsSvc.getPeriod(frequency, date), now) }
    : Object.fromEntries(periodsSvc.FREQUENCIES.map((f) => [f, periodView(periodsSvc.getPeriod(f, now), now)]));

  res.json({ success: true, data: { scope, mode, frequency, periods, generatedAt: now, kpiAccess, summary, people: cards } });
});

// ---------------------------------------------------------------------------------------------
// GET /api/team/members  (the directory)
// ---------------------------------------------------------------------------------------------
exports.getMembers = asyncHandler(async (req, res) => {
  const filter = { isServiceAccount: { $ne: true } };
  filter.isActive = req.query.active === 'false' ? false : true;
  if (req.query.jobRole) filter.jobRole = req.query.jobRole;
  const q = String(req.query.q || '').trim();
  if (q) {
    const source = escapeRegex(q);
    filter.$or = [
      { firstName: { $regex: source, $options: 'i' } },
      { lastName: { $regex: source, $options: 'i' } },
      { email: { $regex: source, $options: 'i' } },
      { $expr: { $regexMatch: { input: { $concat: ['$firstName', ' ', '$lastName'] }, regex: source, options: 'i' } } }
    ];
  }
  // an explicit allow-list: never password, reset fields or hourlyRate
  const members = await User.find(filter).select('firstName lastName email phone jobRole role skills isActive avatar').sort({ firstName: 1, lastName: 1 }).limit(MAX_MEMBERS).lean();
  const names = new Map((await Role.find().select('key name').lean()).map((r) => [r.key, r.name]));
  res.json({ success: true, data: members.map((m) => ({ ...m, roleName: names.get(m.role) || null })) });
});

// ---------------------------------------------------------------------------------------------
// GET /api/team/members/:id  (the person page)
// ---------------------------------------------------------------------------------------------
async function kpiSection({ user, req, now, mode, frequency, date, history }) {
  const owners = new Map([[key(user._id), user]]);
  const current = await results.listForOwners({ ownerIds: [user._id], frequency, date, now, viewer: req.user, owners });
  const rows = current.rows;

  // previous-period comparison and the status strips share ONE ranged read per frequency
  const comparisons = {};
  const strips = {};
  const totals = { improved: 0, declined: 0, same: 0, na: 0 };
  const byFrequency = new Map();
  for (const r of rows) {
    if (!byFrequency.has(r.definition.frequency)) byFrequency.set(r.definition.frequency, []);
    byFrequency.get(r.definition.frequency).push(r);
  }

  for (const [f, freqRows] of byFrequency) {
    const anchor = freqRows[0].period.start;                              // every row of one frequency shares the period
    const shown = clampInt(history, 6, 1, 12);
    const list = periodsSvc.listPeriods(f, anchor, Math.max(shown, 2));   // newest first; always includes the previous period
    // The anchor period was already computed above, so the ranged read skips it (no second live calculation) and the
    // same view models fill its slot. Earlier periods are normally closed, i.e. frozen values straight from storage.
    const anchorMs = new Date(anchor).getTime();
    const ranged = await results.listForPeriods({ ownerIds: [user._id], frequency: f, periodStarts: list.filter((p) => new Date(p.start).getTime() !== anchorMs).map((p) => p.start), viewer: req.user, now, owners });
    const rangedByStart = new Map([[anchorMs, freqRows]]);
    for (const r of ranged.rows) {
      const ms = new Date(r.period.start).getTime();
      if (!rangedByStart.has(ms)) rangedByStart.set(ms, []);
      rangedByStart.get(ms).push(r);
    }

    const prevRows = rangedByStart.get(new Date(list[1].start).getTime()) || [];
    const cmp = kpiAgg.compare(freqRows, prevRows);
    cmp.items.forEach((i) => { comparisons[i.assignmentId] = i; });
    Object.keys(totals).forEach((k) => { totals[k] += cmp.totals[k]; });

    const hist = await results.historyStart(f);
    const shownPeriods = list.slice(0, shown).reverse();                  // oldest -> newest
    const grid = kpiAgg.trendGrid({
      periods: shownPeriods, rowsByPeriodStart: rangedByStart, axis: 'definition', historyStart: hist,
      axisItems: freqRows.map((r) => ({ id: r.definition._id, label: r.definition.name }))
    });
    freqRows.forEach((r) => {
      const line = grid.rows.find((g) => g.id === key(r.definition._id));
      strips[r.assignmentId] = { periods: grid.periods, cells: line ? line.cells : [], historyStart: hist };
    });
  }

  return { rows, comparisons, comparisonTotals: totals, strips, periods: current.periods };
}

exports.getMember = asyncHandler(async (req, res) => {
  const now = new Date();
  const id = parseObjectId(req.params.id, 'person');
  const { mode, frequency, date } = parseMode(req.query);
  const user = await User.findOne({ _id: id, isActive: true, isServiceAccount: { $ne: true } })
    .select('firstName lastName email jobRole role').lean();
  if (!user) throw new AppError(NOT_IN_TEAM, 404);

  const kpiAccess = results.canViewAll(req.user);
  const workPeriod = periodsSvc.getPeriod(frequency || 'monthly', date);

  const [kpiResult, workResult] = await Promise.allSettled([
    kpiAccess ? kpiSection({ user, req, now, mode, frequency, date, history: req.query.history }) : Promise.resolve(null),
    work.personWork(user._id, workPeriod, now)
  ]);

  const errors = {};
  if (kpiResult.status === 'rejected') { console.error('[team] kpi section failed:', kpiResult.reason); errors.kpi = 'KPIs could not be loaded just now.'; }
  if (workResult.status === 'rejected') { console.error('[team] work section failed:', workResult.reason); errors.work = 'Work context could not be loaded just now.'; }

  res.json({
    success: true,
    data: {
      user, mode, frequency, kpiAccess, generatedAt: now,
      workPeriod: periodView(workPeriod, now),
      kpi: kpiResult.status === 'fulfilled' ? kpiResult.value : null,
      work: workResult.status === 'fulfilled' ? workResult.value : null,
      ...(Object.keys(errors).length ? { errors } : {})
    }
  });
});

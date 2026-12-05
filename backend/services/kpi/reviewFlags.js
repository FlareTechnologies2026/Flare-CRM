// Raise / promotion review flags from FROZEN monthly standings (models/KpiMonthlyStanding). The system only recommends a
// review; a person with `kpis.review` decides. KPI values are largely self-reported and targets differ by role, so a
// streak is evidence for a conversation, never a decision.
//
// A rule looks at the latest N consecutive frozen months. A flag is raised once per streak: not again while one is
// pending (open / deferred), and not for a window that already produced a flag, so after a decision the same person is
// flagged again only once a fresh full streak has passed.
const KpiMonthlyStanding = require('../../models/KpiMonthlyStanding');
const PerformanceReviewFlag = require('../../models/PerformanceReviewFlag');
const User = require('../../models/User');
const AuditLog = require('../../models/AuditLog');
const { AppError } = require('../../middleware/errorHandler');
const periods = require('./periods');

const key = (id) => String(id);

// Tunable starting points (review after a few months of use)
const REVIEW_RULES = [
  {
    type: 'raise', months: 3,
    criterion: 'Ranked in the top 3 for 3 months in a row',
    qualifies: (row) => Boolean(row && row.eligible && row.rank != null && row.rank <= 3)
  },
  {
    type: 'promotion', months: 6,
    criterion: 'A score of 100 or more (every target met, on average) for 6 months in a row',
    qualifies: (row) => Boolean(row && row.eligible && row.score != null && row.score >= 100)
  }
];
const PENDING = ['open', 'deferred'];
const DECISIONS = ['approved', 'declined', 'deferred'];
const MAX_WINDOW = Math.max(...REVIEW_RULES.map((r) => r.months));

const monthLabel = (monthKey) => {
  const [y, m] = monthKey.split('-').map(Number);
  return periods.getPeriod('monthly', new Date(Date.UTC(y, m - 1, 15))).label;
};

/**
 * Pure. `standings`: frozen standings for CONSECUTIVE months, newest first. Returns the candidates
 * [{ user, type, monthKey, criterion, evidence (oldest first), window (month keys) }] for people in the newest month.
 */
function findStreaks(standings, rules = REVIEW_RULES) {
  if (!standings.length) return [];
  const latest = standings[0];
  const out = [];
  for (const rule of rules) {
    if (standings.length < rule.months) continue;
    const window = standings.slice(0, rule.months);
    for (const row of latest.rows) {
      const uid = key(row.user);
      const mine = window.map((s) => (s.rows || []).find((r) => key(r.user) === uid) || null);
      if (!mine.every((r) => rule.qualifies(r))) continue;
      out.push({
        user: uid, type: rule.type, monthKey: latest.monthKey, criterion: rule.criterion,
        window: window.map((s) => s.monthKey),
        evidence: window.map((s, i) => ({
          monthKey: s.monthKey, label: monthLabel(s.monthKey), rank: mine[i].rank, score: mine[i].score,
          totalRanked: (s.rows || []).filter((r) => r.eligible).length
        })).reverse()
      });
    }
  }
  return out;
}

// The frozen standings for `monthKey` and the months before it, newest first, stopping at the first gap.
async function consecutiveStandings(monthKey, count = MAX_WINDOW) {
  const [y, m] = monthKey.split('-').map(Number);
  const anchor = new Date(Date.UTC(y, m - 1, 15));
  const keys = [];
  for (let i = 0; i < count; i++) keys.push(periods.shiftPeriod('monthly', anchor, -i).key);
  const found = new Map((await KpiMonthlyStanding.find({ monthKey: { $in: keys } }).lean()).map((s) => [s.monthKey, s]));
  const out = [];
  for (const k of keys) {
    if (!found.has(k)) break;
    out.push(found.get(k));
  }
  return out;
}

// Raise the flags a newly frozen month completes. Idempotent (unique {user, type, monthKey} plus the checks below).
async function evaluateMonth(monthKey, now = new Date()) {
  const standings = await consecutiveStandings(monthKey);
  if (!standings.length || standings[0].monthKey !== monthKey) return { created: 0 };
  const candidates = findStreaks(standings);
  let created = 0;
  for (const c of candidates) {
    const existing = await PerformanceReviewFlag.findOne({
      user: c.user, type: c.type,
      $or: [{ status: { $in: PENDING } }, { monthKey: { $in: c.window } }]
    }).select('_id').lean();
    if (existing) continue;
    try {
      await PerformanceReviewFlag.create({
        user: c.user, type: c.type, monthKey: c.monthKey, criterion: c.criterion, evidence: c.evidence,
        status: 'open', history: [{ status: 'open', at: now }]
      });
      created += 1;
    } catch (err) {
      if (!(err && err.code === 11000)) throw err; // another run raised it first
    }
  }
  return { created };
}

const personView = (u) => (u ? { _id: key(u._id), firstName: u.firstName, lastName: u.lastName, jobRole: u.jobRole || null, isActive: u.isActive !== false } : null);

async function toViews(flags) {
  const ids = new Set();
  flags.forEach((f) => { ids.add(key(f.user)); if (f.decidedBy) ids.add(key(f.decidedBy)); });
  const people = new Map((await User.find({ _id: { $in: [...ids] } }).select('firstName lastName jobRole isActive').lean()).map((u) => [key(u._id), u]));
  return flags.map((f) => ({
    id: key(f._id), type: f.type, monthKey: f.monthKey, monthLabel: monthLabel(f.monthKey), criterion: f.criterion,
    evidence: f.evidence, status: f.status, note: f.note || null, createdAt: f.createdAt,
    user: personView(people.get(key(f.user))) || { _id: key(f.user), firstName: 'Deleted', lastName: 'user', jobRole: null, isActive: false },
    decidedBy: f.decidedBy ? personView(people.get(key(f.decidedBy))) : null,
    decidedAt: f.decidedAt || null
  }));
}

// status: 'pending' (open + deferred, the default) | 'decided' | 'all'
async function list({ status = 'pending' } = {}) {
  const filter = status === 'all' ? {} : status === 'decided' ? { status: { $in: ['approved', 'declined'] } } : { status: { $in: PENDING } };
  return toViews(await PerformanceReviewFlag.find(filter).sort({ createdAt: -1 }).limit(200).lean());
}

async function decide(viewer, flagId, { decision, note }, now = new Date()) {
  if (!DECISIONS.includes(decision)) throw new AppError('Choose approved, declined or deferred.', 400);
  const flag = await PerformanceReviewFlag.findById(flagId).lean();
  if (!flag) throw new AppError('Review flag not found', 404);
  if (key(flag.user) === key(viewer._id)) throw new AppError('You cannot decide a review about yourself.', 403);
  const text = note == null ? '' : String(note).trim();
  if (text.length > 500) throw new AppError('The note can be at most 500 characters.', 400);

  // Conditional on the flag still being pending, so two reviewers can't both decide it
  const decided = decision !== 'deferred';
  const updated = await PerformanceReviewFlag.findOneAndUpdate(
    { _id: flag._id, status: { $in: PENDING } },
    {
      $set: { status: decision, note: text || null, decidedBy: decided ? viewer._id : null, decidedAt: decided ? now : null },
      $push: { history: { status: decision, by: viewer._id, at: now, note: text || undefined } }
    },
    { new: true, lean: true }
  );
  if (!updated) throw new AppError('This review has already been decided.', 409);

  await AuditLog.log({
    user: viewer._id, action: 'status_change', entity: 'kpi', entityId: flag._id,
    description: `Recorded a ${flag.type} review decision: ${decision} (flag from ${flag.monthKey})`,
    changes: { before: { status: flag.status }, after: { status: decision, user: key(flag.user) } }
  });
  return (await toViews([updated]))[0];
}

module.exports = { REVIEW_RULES, findStreaks, consecutiveStandings, evaluateMonth, list, decide };

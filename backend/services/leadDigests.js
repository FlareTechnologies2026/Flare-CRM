// Daily lead emails, sent from the morning cron: one digest per owner (what needs attention today) and one summary
// for the CEO. Correctness never depends on when the scheduler starts: every email is claimed in DigestRun before it is
// sent, so a late, repeated or overlapping run cannot send twice, and a failed or stuck one is retried by the next run.
const Lead = require('../models/Lead');
const User = require('../models/User');
const DigestRun = require('../models/DigestRun');
const Settings = require('../models/Settings');
const { sendEmail, appBaseUrl } = require('../utils/emailService');
const { renderOwnerDigest, renderCeoSummary } = require('../utils/leadDigestEmail');
const { OPEN_STAGES, normalizeStage, stageLabel, stageQuery } = require('../utils/leadStages');
const { LEAD_CATEGORY_LABELS } = require('../utils/leadCategories');
const { followUpState } = require('../utils/followUp');
const { todayKey, addDays, istDayRange, istMinutesOfDay } = require('../utils/istDate');
const { getUsdToInr } = require('../utils/exchangeRate');
const { toInr } = require('../utils/leadScore');
const { isAssignableUser } = require('../utils/leadAccess');

const CEO_RECIPIENT_KEY = 'ceo_summary_recipient';
const CEO_RECIPIENT_DEFAULT = 'ceo@flaretechnologies.in'; // used only while the setting is absent
const SEND_FROM_MINUTE = 9 * 60; // 09:00 IST
const SEND_UNTIL_MINUTE = 12 * 60; // retries stop after 12:00 IST
const STALE_CLAIM_MS = 10 * 60 * 1000;
const SECTION_CAP = 25;
const PAUSE_BETWEEN_OWNERS_MS = 600;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');

// ---- claims -----------------------------------------------------------------------------------------------------

// Returns the DigestRun row when this caller may send, or null when the email is already sent or being sent.
async function claim({ kind, dateKey, user }, now = new Date()) {
  const key = { kind, dateKey, ...(user ? { user } : {}) };
  try {
    return await DigestRun.create({ ...key, status: 'sending', claimedAt: now });
  } catch (err) {
    if (err.code !== 11000) throw err;
  }
  // A failed row is retaken; a row stuck in "sending" (the worker died) is retaken after 10 minutes; a sent one never.
  return DigestRun.findOneAndUpdate(
    { ...key, $or: [{ status: 'failed' }, { status: 'sending', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { status: 'sending', claimedAt: now }, $unset: { error: 1 } },
    { new: true }
  );
}

const markSent = (row, now) => DigestRun.updateOne({ _id: row._id }, { $set: { status: 'sent', sentAt: now }, $unset: { error: 1 } });
const markFailed = (row, message) => DigestRun.updateOne({ _id: row._id }, { $set: { status: 'failed', error: String(message || 'send failed').slice(0, 300) } });

// ---- content ----------------------------------------------------------------------------------------------------

const leadView = (l, { rate, today, ownerNames, extra = {} }) => {
  const state = followUpState(l, new Date(`${today}T12:00:00Z`));
  return {
    id: String(l._id),
    name: l.fullName || l.company,
    company: l.company || '',
    owner: l.assignedTo ? ownerNames.get(String(l.assignedTo)) || 'Former team member' : null,
    stage: stageLabel(l.stage),
    category: LEAD_CATEGORY_LABELS[l.category] || null,
    proposalInr: l.proposal && l.proposal.amount ? toInr(l.proposal.amount, l.proposal.currency, rate) : null,
    followUpDate: l.nextFollowUpDate || null,
    daysOverdue: state.state === 'overdue' ? state.daysOverdue : 0,
    link: `${appBaseUrl()}/leads/${l._id}`,
    alsoNotes: [],
    ...extra
  };
};

const capped = (items, cap = SECTION_CAP) => ({ shown: items.slice(0, cap), more: Math.max(0, items.length - cap) });

// Open, active leads that need attention today: overdue, due today, or no follow-up date.
async function attentionLeads(today, ownerFilter = {}) {
  return Lead.find({
    isActive: true,
    stage: stageQuery(OPEN_STAGES),
    $or: [{ nextFollowUpDate: { $lte: today, $gt: '' } }, { nextFollowUpDate: null }, { nextFollowUpDate: { $exists: false } }, { nextFollowUpDate: '' }],
    ...ownerFilter
  }).select('firstName lastName company entityType stage category assignedTo nextFollowUpDate proposal');
}

// Everything one owner needs today; null when there is nothing to say (no email is sent then).
function buildOwnerDigest({ owner, leads, today, rate }) {
  const ctx = { rate, today, ownerNames: new Map() };
  const mk = (l) => leadView(l, ctx);
  const overdue = leads.filter((l) => followUpState(l, new Date(`${today}T12:00:00Z`)).state === 'overdue').sort((a, b) => a.nextFollowUpDate.localeCompare(b.nextFollowUpDate));
  const dueToday = leads.filter((l) => l.nextFollowUpDate === today);
  const missing = leads.filter((l) => !l.nextFollowUpDate);
  if (!overdue.length && !dueToday.length && !missing.length) return null;

  const listLink = (state) => `${appBaseUrl()}/leads?assignedTo=${owner._id}&followUp=${state}`;
  const section = (title, items, state) => {
    const { shown, more } = capped(items);
    return { title, total: items.length, leads: shown.map(mk), more, moreLink: listLink(state) };
  };
  const sections = [
    dueToday.length && section('Due today', dueToday, 'due_today'),
    overdue.length && section('Overdue', overdue, 'overdue'),
    missing.length && section('Missing follow-up date', missing, 'missing')
  ].filter(Boolean);
  return {
    dateKey: today,
    ownerName: owner.firstName,
    counts: { dueToday: dueToday.length, overdue: overdue.length, missing: missing.length },
    sections,
    crmLink: `${appBaseUrl()}/leads?assignedTo=${owner._id}`
  };
}

// Stage changes made on the IST day `dayKey`: distinct leads, the latest change of that day, tolerant of duplicate
// history entries and legacy names. The entry written when a lead was created is not a stage change.
function stageChangeOf(lead, dayKey) {
  const { start, end } = istDayRange(dayKey);
  const history = [...(lead.stageHistory || [])].sort((a, b) => new Date(a.changedAt) - new Date(b.changedAt));
  let found = null;
  history.forEach((entry, i) => {
    const at = new Date(entry.changedAt);
    if (at < start || at >= end) return;
    const to = normalizeStage(entry.stage);
    let from = null;
    for (let j = i - 1; j >= 0; j -= 1) {
      if (normalizeStage(history[j].stage) !== to) { from = normalizeStage(history[j].stage); break; }
    }
    if (!from) {
      if (i === 0 && to === 'new') return; // the creation entry
      if (to === 'new') return;
      from = 'new'; // a first recorded change on a lead from before creation was logged: it started as New
    }
    if (from === to) return;
    found = { from, to };
  });
  return found;
}

async function buildCeoSummary({ today, rate }) {
  const yesterday = addDays(today, -1);
  const { start, end } = istDayRange(yesterday);
  const [attention, created, changedCandidates] = await Promise.all([
    attentionLeads(today),
    Lead.find({ isActive: true, createdAt: { $gte: start, $lt: end } }).select('firstName lastName company entityType stage category assignedTo nextFollowUpDate proposal'),
    Lead.find({ isActive: true, stageHistory: { $elemMatch: { changedAt: { $gte: start, $lt: end } } } })
      .select('firstName lastName company entityType stage category assignedTo nextFollowUpDate proposal stageHistory')
  ]);
  const dueToday = attention.filter((l) => l.nextFollowUpDate === today);
  const overdue = attention.filter((l) => l.nextFollowUpDate && l.nextFollowUpDate < today).sort((a, b) => a.nextFollowUpDate.localeCompare(b.nextFollowUpDate));
  const changes = new Map();
  changedCandidates.forEach((l) => { const c = stageChangeOf(l, yesterday); if (c) changes.set(String(l._id), { lead: l, change: c }); });

  const ownerIds = [...new Set([...attention, ...created, ...[...changes.values()].map((c) => c.lead)].map((l) => l.assignedTo && String(l.assignedTo)).filter(Boolean))];
  const users = await User.find({ _id: { $in: ownerIds } }).select('firstName lastName');
  const ownerNames = new Map(users.map((u) => [String(u._id), personName(u)]));
  const ctx = { rate, today, ownerNames };

  // Each lead appears once, under the highest-priority section it qualifies for: Overdue, Due today, Stage changes, New.
  const qualifies = new Map(); // id -> { overdue, dueToday, stage, new }
  const flag = (l, k) => { const id = String(l._id); qualifies.set(id, { ...(qualifies.get(id) || {}), [k]: true }); };
  overdue.forEach((l) => flag(l, 'overdue'));
  dueToday.forEach((l) => flag(l, 'dueToday'));
  changes.forEach(({ lead }) => flag(lead, 'stage'));
  created.forEach((l) => flag(l, 'new'));
  const LABELS = { overdue: 'also overdue', dueToday: 'also due today', stage: 'also changed stage yesterday', new: 'also new yesterday' };
  const alsoFor = (l, own) => Object.keys(qualifies.get(String(l._id))).filter((k) => k !== own).map((k) => {
    if (k !== 'stage') return LABELS[k];
    const c = changes.get(String(l._id)).change;
    return `${LABELS.stage} (${stageLabel(c.from)} → ${stageLabel(c.to)})`;
  });

  const placed = new Set();
  const take = (items, own, extraFor) => items.filter((l) => !placed.has(String(l._id))).map((l) => {
    placed.add(String(l._id));
    return leadView(l, { ...ctx, extra: { alsoNotes: alsoFor(l, own), ...(extraFor ? extraFor(l) : {}) } });
  });
  const lists = {
    overdue: take(overdue, 'overdue'),
    dueToday: take(dueToday, 'dueToday'),
    stage: take([...changes.values()].map((c) => c.lead), 'stage', (l) => {
      const c = changes.get(String(l._id)).change;
      return { transition: `${stageLabel(c.from)} → ${stageLabel(c.to)}` };
    }),
    new: take(created, 'new')
  };

  const crm = appBaseUrl();
  const section = (title, key, listState) => {
    const all = lists[key];
    const { shown, more } = capped(all);
    const byOwner = new Map();
    shown.forEach((l) => { const k = l.owner || ''; if (!byOwner.has(k)) byOwner.set(k, []); byOwner.get(k).push(l); });
    const groups = [...byOwner.entries()]
      .map(([owner, leads]) => ({ owner: owner || null, leads }))
      .sort((a, b) => (a.owner === null) - (b.owner === null) || String(a.owner).localeCompare(String(b.owner)));
    return { title, total: all.length, shown: shown.length, more, groups, moreLink: `${crm}/leads${listState ? `?followUp=${listState}` : ''}` };
  };
  return {
    dateKey: today,
    counts: { new: created.length, dueToday: dueToday.length, overdue: overdue.length, stageChanges: changes.size },
    sections: [
      section('Overdue', 'overdue', 'overdue'),
      section('Due today', 'dueToday', 'due_today'),
      section('Stage changes yesterday', 'stage'),
      section('New leads yesterday', 'new')
    ],
    crmLink: `${crm}/leads`
  };
}

// ---- sending ----------------------------------------------------------------------------------------------------

async function ceoRecipient() {
  const raw = await Settings.getValue(CEO_RECIPIENT_KEY, null);
  const value = String((raw && typeof raw === 'object' ? raw.value : raw) || CEO_RECIPIENT_DEFAULT).trim();
  return EMAIL_RE.test(value) ? value : null;
}

async function deliver(row, to, rendered, now, send) {
  try {
    const result = await send({ to, subject: rendered.subject, html: rendered.html, text: rendered.text });
    if (result && result.success === false) {
      await markFailed(row, result.error);
      return false;
    }
    await markSent(row, now);
    return true;
  } catch (err) {
    await markFailed(row, err.message);
    return false;
  }
}

/**
 * Runs the day's lead emails. Safe to call repeatedly: nothing already sent is sent again.
 * Not before 09:00 IST, and not after 12:00 IST (the scheduler stops retrying then).
 */
async function runLeadDigests({ now = new Date(), send = sendEmail, pause = sleep, pauseMs = PAUSE_BETWEEN_OWNERS_MS } = {}) {
  const minutes = istMinutesOfDay(now);
  if (minutes < SEND_FROM_MINUTE) return { status: 'too_early' };
  if (minutes > SEND_UNTIL_MINUTE) return { status: 'too_late' };

  const today = todayKey(now);
  const rate = await getUsdToInr();
  const result = { status: 'ran', dateKey: today, ceo: 'skipped', owners: { sent: 0, failed: 0, skipped: 0, alreadySent: 0 } };

  // CEO summary
  const to = await ceoRecipient();
  if (!to) {
    console.warn('[lead-digests] The CEO summary recipient is not a valid email address; skipping the summary');
  } else {
    const row = await claim({ kind: 'ceo_summary', dateKey: today }, now);
    if (!row) {
      result.ceo = 'already_sent_or_in_progress';
    } else {
      try {
        const ok = await deliver(row, to, renderCeoSummary(await buildCeoSummary({ today, rate })), now, send);
        result.ceo = ok ? 'sent' : 'failed';
      } catch (err) {
        await markFailed(row, err.message);
        result.ceo = 'failed';
      }
    }
  }

  // Owner digests, one at a time. One failure never stops the others.
  const leads = await attentionLeads(today, { assignedTo: { $ne: null } });
  const byOwner = new Map();
  leads.forEach((l) => { const k = String(l.assignedTo); if (!byOwner.has(k)) byOwner.set(k, []); byOwner.get(k).push(l); });
  const owners = await User.find({ _id: { $in: [...byOwner.keys()] } }).select('firstName lastName email isActive isServiceAccount');
  let first = true;
  for (const owner of owners) {
    if (!isAssignableUser(owner) || !owner.email) { result.owners.skipped += 1; continue; }
    const data = buildOwnerDigest({ owner, leads: byOwner.get(String(owner._id)), today, rate });
    if (!data) { result.owners.skipped += 1; continue; }
    try {
      const row = await claim({ kind: 'owner_digest', dateKey: today, user: owner._id }, now);
      if (!row) { result.owners.alreadySent += 1; continue; }
      if (!first && pauseMs) await pause(pauseMs);
      first = false;
      const ok = await deliver(row, owner.email, renderOwnerDigest(data), now, send);
      result.owners[ok ? 'sent' : 'failed'] += 1;
    } catch (err) {
      console.error('[lead-digests] An owner digest failed:', err.message);
      result.owners.failed += 1;
    }
  }
  return result;
}

module.exports = {
  CEO_RECIPIENT_KEY, CEO_RECIPIENT_DEFAULT, SECTION_CAP, STALE_CLAIM_MS,
  runLeadDigests, buildOwnerDigest, buildCeoSummary, stageChangeOf, claim, ceoRecipient
};

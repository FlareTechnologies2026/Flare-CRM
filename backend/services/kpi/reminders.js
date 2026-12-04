// KPI reminders and alerts (the morning cron, GET /api/cron/kpi-reminders, 09:00-12:00 IST).
//
// Owner nudge (daily, only when there is something new to say), one email per person per day:
//   - due soon:  a manual KPI with no value yet, its period ending within DUE_SOON_DAYS;
//   - stale:     a manual KPI that builds up and hasn't been updated for STALE_DAYS (services/kpi/status.js);
//   - off track: any KPI whose running period is currently off track;
//   - goal check-in due: an active goal they own with no check-in for goals.CHECK_IN_DAYS.
// Each reason is sent once: once an email carrying it is sent it is never repeated (KpiNotice.items).
// Manager digest (Mondays), one email per week to everyone with kpis.view_all / kpis.manage / Super Admin: where the
// team stands now and who needs attention.
//
// Correctness never depends on when the scheduler starts: every email is claimed in KpiNotice before it is sent, so a
// late, repeated or overlapping run cannot send twice, and a failed or stuck one is retried by the next run that day.
const User = require('../../models/User');
const KpiNotice = require('../../models/KpiNotice');
const { sendEmail, appBaseUrl } = require('../../utils/emailService');
const { todayKey, istMinutesOfDay, weekdayOf } = require('../../utils/istDate');
const { formatValue } = require('./status');
const results = require('./results');
const leaderboard = require('./leaderboard');
const periods = require('./periods');
// required lazily in runKpiReminders: services/goals.js loads the KPI engine too
const goalsService = () => require('../goals');

const SEND_FROM_MINUTE = 9 * 60;   // 09:00 IST
const SEND_UNTIL_MINUTE = 12 * 60; // the scheduler stops retrying at 12:00 IST
const DUE_SOON_DAYS = 3;
const STALE_CLAIM_MS = 10 * 60 * 1000;
const PAUSE_MS = 600;               // between emails, to stay inside the provider's rate limit
const DIGEST_LIST_CAP = 15;
const DAY_MS = 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const deps = { send: sendEmail, pause: (ms) => new Promise((r) => setTimeout(r, ms)) }; // mutable for tests
const key = (id) => String(id);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');
const hasPerm = (u, p) => u.role === 'superadmin' || (u.permissions || []).includes(p);
const isManager = (u) => hasPerm(u, 'kpis.view_all') || hasPerm(u, 'kpis.manage');
const deliverable = (u) => Boolean(u && u.isActive && !u.isServiceAccount && u.email && EMAIL_RE.test(u.email));
const optedOut = (u) => u.kpiReminderEmails === false; // set on the Profile page; missing means on
const optOutText = () => `You can turn these emails off on your Profile page: ${appBaseUrl()}/profile`;
const optOutHtml = () => `<p style="color:#6b7080;font-size:12px;">You can turn these emails off on your <a href="${esc(`${appBaseUrl()}/profile`)}">Profile page</a>.</p>`;

// ---------------------------------------------------------------------------------------------------------------------
// What to say
// ---------------------------------------------------------------------------------------------------------------------
// Pure. rows: one person's resolved current-period KPI rows. Returns [{ key, kind, row }].
function ownerItems(rows, now) {
  const out = [];
  for (const r of rows) {
    if (r.state !== 'open') continue;
    const a = r.assignmentId;
    const end = new Date(r.period.end).getTime();
    const manual = r.definition.source === 'manual';
    if (manual && r.status === 'no_data' && end > now.getTime() && end - now.getTime() <= DUE_SOON_DAYS * DAY_MS) {
      out.push({ key: `due:${a}:${r.period.key}`, kind: 'due', row: r });
    }
    if (manual && r.stale) {
      out.push({ key: `stale:${a}:${r.period.key}:${new Date(r.lastUpdatedAt).getTime()}`, kind: 'stale', row: r });
    }
    if (r.status === 'off_track') out.push({ key: `off:${a}:${r.period.key}`, kind: 'off', row: r });
  }
  return out;
}

const valueLine = (r) => `${formatValue(r.actual, r.definition.unit)} of ${r.target == null ? 'no target' : formatValue(r.target, r.definition.unit)}`;

function renderOwnerNudge(person, items) {
  const due = items.filter((i) => i.kind === 'due');
  const stale = items.filter((i) => i.kind === 'stale');
  const off = items.filter((i) => i.kind === 'off');
  const goals = items.filter((i) => i.kind === 'goal');
  const sections = [];
  if (due.length) sections.push({ title: 'Update before the period ends', lines: due.map((i) => `${i.row.definition.name} (${i.row.period.label}): no value yet, updates close when the period ends on ${periods.formatIstDay(new Date(new Date(i.row.period.end).getTime() - 1), true)}.`) });
  if (stale.length) sections.push({ title: 'Not updated for a while', lines: stale.map((i) => `${i.row.definition.name}: last updated ${periods.formatIstDay(i.row.lastUpdatedAt, true)} (${valueLine(i.row)}).`) });
  if (off.length) sections.push({ title: 'Off track', lines: off.map((i) => `${i.row.definition.name}: ${i.row.explanation}`) });
  if (goals.length) sections.push({ title: 'Goal check-in due', lines: goals.map((i) => `${i.goal.title}: ${i.goal.lastCheckIn ? `last check-in ${periods.formatIstDay(i.goal.lastCheckIn.at, true)}` : 'no check-in yet'}. Post a short update so everyone knows how it is going.`) });

  const url = `${appBaseUrl()}/kpis`;
  const count = items.length;
  const subject = due.length ? `KPI update needed: ${due.length} KPI${due.length === 1 ? '' : 's'} due soon`
    : goals.length === count ? `Goal check-in due (${count})` : `Your KPIs need attention (${count})`;
  const text = [`Hi ${person.firstName || 'there'},`, '', ...sections.flatMap((s) => [`${s.title}:`, ...s.lines.map((l) => `- ${l}`), '']), `Open your KPIs: ${url}`, '', 'Flare CRM', '', optOutText()].join('\n');
  const html = `<p>Hi ${esc(person.firstName || 'there')},</p>${sections.map((s) => `<p><strong>${esc(s.title)}</strong></p><ul>${s.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`).join('')}`
    + `<p><a href="${esc(url)}" style="background-color:#0a1f3f;color:#edbc5c;padding:10px 20px;text-decoration:none;border-radius:5px;">Open my KPIs</a></p><p>Flare CRM</p>${optOutHtml()}`;
  return { subject, text, html };
}

// rows: every active person's current-period rows; standings: this month's live leaderboard (ranked people first)
function buildManagerDigest(rows, standings) {
  const byPerson = new Map();
  for (const r of rows) {
    if (!r.owner || !r.owner._id) continue;
    const k = key(r.owner._id);
    if (!byPerson.has(k)) byPerson.set(k, { name: personName(r.owner), off: 0, risk: 0, awaiting: 0, good: 0 });
    const p = byPerson.get(k);
    if (r.severity === 'bad') p.off += 1;
    else if (r.severity === 'band') p.risk += 1;
    else if (r.bucket === 'awaiting') p.awaiting += 1;
    else if (r.bucket === 'good') p.good += 1;
  }
  const people = [...byPerson.values()];
  const attention = people.filter((p) => p.off || p.risk || p.awaiting)
    .sort((a, b) => b.off - a.off || b.risk - a.risk || b.awaiting - a.awaiting || a.name.localeCompare(b.name));
  return {
    totals: {
      people: people.length,
      kpis: rows.length,
      good: rows.filter((r) => r.bucket === 'good').length,
      below: rows.filter((r) => r.bucket === 'below').length,
      awaiting: rows.filter((r) => r.bucket === 'awaiting').length
    },
    attention: attention.slice(0, DIGEST_LIST_CAP),
    more: Math.max(0, attention.length - DIGEST_LIST_CAP),
    top: standings.filter((s) => s.eligible).slice(0, 3).map((s) => ({ name: personName(s), score: s.score, rank: s.rank }))
  };
}

function renderManagerDigest(person, d, monthLabel) {
  const url = `${appBaseUrl()}/team`;
  const t = d.totals;
  const head = `${t.good} of ${t.kpis} KPI results across ${t.people} people are on target right now; ${t.below} are below target and ${t.awaiting} are awaiting an update or too early to judge.`;
  const lines = d.attention.map((p) => `${p.name}: ${[p.off && `${p.off} off track`, p.risk && `${p.risk} at risk`, p.awaiting && `${p.awaiting} awaiting update`].filter(Boolean).join(', ')}`);
  const top = d.top.map((p) => `#${p.rank} ${p.name} (${p.score})`).join(', ');
  const text = [`Hi ${person.firstName || 'there'},`, '', head, '', 'Who needs attention:', ...(lines.length ? lines.map((l) => `- ${l}`) : ['- Nobody right now.']),
    ...(d.more ? [`- and ${d.more} more`] : []), '', top ? `Leaderboard so far in ${monthLabel}: ${top}` : '', '', `Open Team: ${url}`, '', 'Flare CRM', '', optOutText()].join('\n');
  const html = `<p>Hi ${esc(person.firstName || 'there')},</p><p>${esc(head)}</p><p><strong>Who needs attention</strong></p><ul>${lines.length ? lines.map((l) => `<li>${esc(l)}</li>`).join('') : '<li>Nobody right now.</li>'}${d.more ? `<li>and ${d.more} more</li>` : ''}</ul>`
    + (top ? `<p><strong>Leaderboard so far in ${esc(monthLabel)}:</strong> ${esc(top)}</p>` : '')
    + `<p><a href="${esc(url)}" style="background-color:#0a1f3f;color:#edbc5c;padding:10px 20px;text-decoration:none;border-radius:5px;">Open Team</a></p><p>Flare CRM</p>${optOutHtml()}`;
  return { subject: `Weekly KPI digest: ${t.below} below target, ${t.awaiting} awaiting update`, text, html };
}

// ---------------------------------------------------------------------------------------------------------------------
// Claims and sending
// ---------------------------------------------------------------------------------------------------------------------
async function claim({ kind, dateKey, user, items }, now) {
  const base = { kind, dateKey, user };
  try {
    return await KpiNotice.create({ ...base, items, status: 'sending', claimedAt: now });
  } catch (err) {
    if (!(err && err.code === 11000)) throw err;
  }
  return KpiNotice.findOneAndUpdate(
    { ...base, $or: [{ status: 'failed' }, { status: 'sending', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { status: 'sending', claimedAt: now, items }, $unset: { error: 1 } },
    { new: true }
  );
}

async function deliver(row, to, mail, now) {
  try {
    const result = await deps.send({ to, subject: mail.subject, text: mail.text, html: mail.html });
    if (result && result.success === false) throw new Error(result.error || 'send failed');
    await KpiNotice.updateOne({ _id: row._id }, { $set: { status: 'sent', sentAt: now }, $unset: { error: 1 } });
    return true;
  } catch (err) {
    await KpiNotice.updateOne({ _id: row._id }, { $set: { status: 'failed', error: String((err && err.message) || 'send failed').slice(0, 300) } });
    console.error(`[kpi-reminders] A ${row.kind} email failed`); // no personal data in the log
    return false;
  }
}

/**
 * The morning tick. Safe to call repeatedly: nothing already sent is sent again. Returns
 * { status: 'too_early' | 'too_late' | 'ran', owners: {sent, failed, skipped}, managers: {...} }.
 */
async function runKpiReminders({ now = new Date() } = {}) {
  const minutes = istMinutesOfDay(now);
  if (minutes < SEND_FROM_MINUTE) return { status: 'too_early' };
  if (minutes > SEND_UNTIL_MINUTE) return { status: 'too_late' };
  const today = todayKey(now);
  const out = { status: 'ran', dateKey: today, owners: { sent: 0, failed: 0, nothingNew: 0, alreadySent: 0, optedOut: 0 }, managers: { sent: 0, failed: 0, alreadySent: 0, optedOut: 0, notMonday: weekdayOf(today) !== 1 } };

  const people = await User.find({ isActive: true, isServiceAccount: { $ne: true } }).select('firstName lastName email role permissions isActive isServiceAccount jobRole kpiReminderEmails').lean();
  if (!people.length) return out;
  const owners = new Map(people.map((u) => [key(u._id), u]));
  const { rows } = await results.listForOwners({ ownerIds: people.map((u) => u._id), date: now, now, viewer: null, owners });
  let first = true;
  const pause = async () => { if (!first) await deps.pause(PAUSE_MS); first = false; };

  // Owner nudges
  const rowsByOwner = new Map();
  for (const r of rows) {
    if (!r.owner || !r.owner._id) continue;
    const k = key(r.owner._id);
    if (!rowsByOwner.has(k)) rowsByOwner.set(k, []);
    rowsByOwner.get(k).push(r);
  }
  const candidatesByOwner = new Map([...rowsByOwner].map(([id, list]) => [id, ownerItems(list, now)]));
  for (const { goal, since } of await goalsService().dueCheckIns(now)) {
    const id = key(goal.owner);
    if (!candidatesByOwner.has(id)) candidatesByOwner.set(id, []);
    candidatesByOwner.get(id).push({ key: `goal:${goal._id}:${since.getTime()}`, kind: 'goal', goal });
  }
  for (const [id, candidates] of candidatesByOwner) {
    const person = owners.get(id);
    if (!deliverable(person) || !candidates.length) continue;
    if (optedOut(person)) { out.owners.optedOut += 1; continue; }
    const done = new Set((await KpiNotice.find({ user: person._id, status: 'sent', items: { $in: candidates.map((c) => c.key) } }).select('items').lean()).flatMap((n) => n.items));
    const fresh = candidates.filter((c) => !done.has(c.key));
    if (!fresh.length) { out.owners.nothingNew += 1; continue; }
    const row = await claim({ kind: 'owner_nudge', dateKey: today, user: person._id, items: fresh.map((c) => c.key) }, now);
    if (!row) { out.owners.alreadySent += 1; continue; }
    await pause();
    out.owners[(await deliver(row, person.email, renderOwnerNudge(person, fresh), now)) ? 'sent' : 'failed'] += 1;
  }

  // Manager digest (Mondays)
  if (weekdayOf(today) === 1 && rows.length) {
    const month = periods.getPeriod('monthly', now);
    const digest = buildManagerDigest(rows, await leaderboard.computeStandings(month, now));
    for (const person of people) {
      if (!isManager(person) || !deliverable(person)) continue;
      if (optedOut(person)) { out.managers.optedOut += 1; continue; }
      const row = await claim({ kind: 'manager_digest', dateKey: today, user: person._id, items: [`digest:${today}`] }, now);
      if (!row) { out.managers.alreadySent += 1; continue; }
      await pause();
      out.managers[(await deliver(row, person.email, renderManagerDigest(person, digest, month.label), now)) ? 'sent' : 'failed'] += 1;
    }
  }
  return out;
}

module.exports = { DUE_SOON_DAYS, STALE_CLAIM_MS, deps, ownerItems, buildManagerDigest, renderOwnerNudge, renderManagerDigest, runKpiReminders };

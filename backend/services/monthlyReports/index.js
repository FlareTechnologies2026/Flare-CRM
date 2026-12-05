// The monthly job and the monthly reports. Runs daily (GET /api/cron/monthly-reports, 02:00 IST); on the 1st (or
// leaderboard.FREEZE_AFTER_DAYS after the month ends, if that is set) it handles the previous IST month, once:
//   1. closes any KPI periods still due (the daily KPI job normally has) and refuses to go on while a period that ended in
//      the window is still open (an automatic metric is unavailable): the run fails and the next tick retries;
//   2. freezes the leaderboard (leaderboard.freezeMonth);
//   3. raises review flags (reviewFlags.evaluateMonth);
//   4. generates an employee report for everyone on the frozen leaderboard and a client report for every client with work
//      or meetings in the month (snapshots in MonthlyReport.data);
//   5. emails each employee their report (claimed per report, retried up to MAX_EMAIL_ATTEMPTS).
// Client reports are never sent by the job: they wait as drafts until someone with `reports.send` sends them.
// Every step is idempotent and the run is claimed in MonthlyReportRun, so a repeated or overlapping run does nothing twice.
const MonthlyReport = require('../../models/MonthlyReport');
const MonthlyReportRun = require('../../models/MonthlyReportRun');
const KpiPeriodResult = require('../../models/KpiPeriodResult');
const Client = require('../../models/Client');
const User = require('../../models/User');
const AuditLog = require('../../models/AuditLog');
const { AppError } = require('../../middleware/errorHandler');
const { sendEmail } = require('../../utils/emailService');
const periods = require('../kpi/periods');
const kpiResults = require('../kpi/results');
const leaderboard = require('../kpi/leaderboard');
const reviewFlags = require('../kpi/reviewFlags');
const clientKpis = require('../clientKpis');
const jobRoles = require('../jobRoles');
const content = require('./content');
const pdf = require('./pdf');

const STALE_CLAIM_MS = 10 * 60 * 1000;
const MAX_EMAIL_ATTEMPTS = 3;
const deps = { send: sendEmail }; // mutable on purpose so tests can swap the sender

const key = (id) => String(id);
const hasPerm = (user, perm) => Boolean(user && (user.role === 'superadmin' || (user.permissions || []).includes(perm)));
const escapeHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'report';
const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');
const monthOf = (monthKey) => leaderboard.parseMonth(monthKey);

// ---------------------------------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------------------------------
async function claimRun(monthKey, now) {
  try {
    return await MonthlyReportRun.create({ monthKey, status: 'running', attempts: 1, claimedAt: now });
  } catch (err) {
    if (!(err && err.code === 11000)) throw err;
  }
  // A failed run is retaken; a run stuck in "running" (the worker died) after 10 minutes; a done one never.
  return MonthlyReportRun.findOneAndUpdate(
    { monthKey, $or: [{ status: 'failed' }, { status: 'running', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { status: 'running', claimedAt: now }, $inc: { attempts: 1 }, $unset: { error: 1 } },
    { new: true }
  );
}

async function generateReports(month, standing, now) {
  const history = await reviewFlags.consecutiveStandings(month.key, 6);
  const labels = new Map((await jobRoles.listJobRoles()).map((r) => [r.key, r.label]));
  const people = new Map((await User.find({ _id: { $in: standing.rows.map((r) => r.user) } }).select('email isActive').lean()).map((u) => [key(u._id), u]));
  const base = { monthKey: month.key, periodStart: month.start, periodEnd: month.end, generatedAt: now };
  const insert = async (doc) => {
    try { await MonthlyReport.create({ ...base, ...doc }); return 1; } catch (err) { if (err && err.code === 11000) return 0; throw err; }
  };

  let employeeReports = 0;
  for (const row of standing.rows) {
    if (await MonthlyReport.exists({ kind: 'employee', monthKey: month.key, user: row.user })) continue;
    const data = await content.employeeReportData({ month, row, history, jobRoleLabel: labels.get(row.jobRole), now });
    const u = people.get(key(row.user));
    const deliverable = Boolean(u && u.isActive && u.email);
    employeeReports += await insert({
      kind: 'employee', user: row.user, client: null, subjectName: personName(row) || 'Employee', data,
      status: deliverable ? 'pending' : 'skipped', recipient: deliverable ? u.email : null
    });
  }

  let clientReports = 0;
  const clients = await Client.find({}).select('companyName displayName accountManager').lean();
  for (const client of clients) {
    if (await MonthlyReport.exists({ kind: 'client', monthKey: month.key, client: client._id })) continue;
    const data = await content.clientReportData({ month, client, now });
    if (!data) continue; // nothing happened for this client this month
    clientReports += await insert({ kind: 'client', user: null, client: client._id, subjectName: data.client.name, data, status: 'draft', recipient: null });
  }
  return { employeeReports, clientReports };
}

function composeEmail(report, { contactName = null } = {}) {
  const d = report.data;
  if (report.kind === 'employee') {
    const s = d.standing;
    const line = s.rank ? `Your score was ${s.score} and you ranked #${s.rank} of ${s.totalRanked}.` : `Your score was ${s.score == null ? 'not available' : s.score}. ${s.reason || ''}`.trim();
    return {
      subject: `Your performance report for ${d.month.label}`,
      text: `Hi ${d.person.firstName || 'there'},\n\nYour monthly performance report for ${d.month.label} is attached. ${line}\n\nYou can also find it in the CRM under KPIs → Leaderboard.\n\nFlare CRM`,
      html: `<p>Hi ${escapeHtml(d.person.firstName || 'there')},</p><p>Your monthly performance report for <strong>${escapeHtml(d.month.label)}</strong> is attached. ${escapeHtml(line)}</p><p>You can also find it in the CRM under KPIs → Leaderboard.</p><p>Flare CRM</p>`,
      render: () => pdf.renderEmployeeReport(d)
    };
  }
  const sign = d.accountManager ? `${d.accountManager}\nFlare Technologies` : 'Flare Technologies';
  return {
    subject: `${d.client.name}: monthly work report for ${d.month.label}`,
    text: `Hello ${contactName || 'there'},\n\nPlease find attached our work report for ${d.client.name} for ${d.month.label}: ${d.delivery.completed} task(s) completed and ${d.meetings.length} meeting(s).\n\nKind regards,\n${sign}`,
    html: `<p>Hello ${escapeHtml(contactName || 'there')},</p><p>Please find attached our work report for <strong>${escapeHtml(d.client.name)}</strong> for ${escapeHtml(d.month.label)}: ${d.delivery.completed} task(s) completed and ${d.meetings.length} meeting(s).</p><p>Kind regards,<br>${escapeHtml(sign).replace(/\n/g, '<br>')}</p>`,
    render: () => pdf.renderClientReport(d)
  };
}

const filenameFor = (r) => `flare-${r.kind}-report-${r.monthKey}-${slug(r.subjectName)}.pdf`;

// Claim one report and email it. Returns 'sent' | 'failed' | 'busy' (someone else holds it, or it is not sendable).
async function deliver(id, now, sender, { from, recipient = null, contactName = null, replyTo = null }) {
  const claimed = await MonthlyReport.findOneAndUpdate(
    { _id: id, $or: [{ status: { $in: from } }, { status: 'sending', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { status: 'sending', claimedAt: now, ...(recipient ? { recipient } : {}) }, $inc: { attempts: 1 } },
    { new: true, lean: true }
  );
  if (!claimed) return 'busy';
  try {
    const mail = composeEmail(claimed, { contactName });
    const buffer = await mail.render();
    const result = await deps.send({
      to: claimed.recipient, subject: mail.subject, text: mail.text, html: mail.html, ...(replyTo ? { replyTo } : {}),
      attachments: [{ filename: filenameFor(claimed), content: buffer, contentType: 'application/pdf' }]
    });
    if (result && result.success === false) throw new Error(result.error || 'send failed');
    await MonthlyReport.updateOne({ _id: id }, { $set: { status: 'sent', sentAt: now, sentBy: sender ? sender._id : null, error: null } });
    return 'sent';
  } catch (err) {
    await MonthlyReport.updateOne({ _id: id }, { $set: { status: 'failed', error: String((err && err.message) || 'send failed').slice(0, 300) } });
    console.error(`[monthly-reports] Sending the ${claimed.kind} report for ${claimed.monthKey} failed`); // no personal data in the log
    return 'failed';
  }
}

async function sendPendingEmployeeReports(monthKey, now) {
  const stale = new Date(now.getTime() - STALE_CLAIM_MS);
  const due = await MonthlyReport.find({
    kind: 'employee', monthKey,
    $or: [{ status: { $in: ['pending', 'failed'] }, attempts: { $lt: MAX_EMAIL_ATTEMPTS } }, { status: 'sending', claimedAt: { $lt: stale } }]
  }).select('_id').lean();
  let emailed = 0;
  let emailFailed = 0;
  for (const { _id } of due) {
    const outcome = await deliver(_id, now, null, { from: ['pending', 'failed'] });
    if (outcome === 'sent') emailed += 1;
    else if (outcome === 'failed') emailFailed += 1;
  }
  const retryable = await MonthlyReport.countDocuments({ kind: 'employee', monthKey, status: 'failed', attempts: { $lt: MAX_EMAIL_ATTEMPTS } });
  return { emailed, emailFailed, retryable };
}

/**
 * The daily tick. Returns { status, month, ... } where status is one of:
 * waiting (only when FREEZE_AFTER_DAYS > 0 and it hasn't passed), done, already_done, busy (another run holds it), failed (retried
 * by the next tick; the cron endpoint answers 500).
 */
async function runMonthlyReports({ now = new Date() } = {}) {
  const month = periods.shiftPeriod('monthly', now, -1);
  const readyAt = leaderboard.freezesAt(month);
  if (now < readyAt) return { status: 'waiting', month: month.key, readyAt };

  const run = await claimRun(month.key, now);
  if (!run) {
    const existing = await MonthlyReportRun.findOne({ monthKey: month.key }).lean();
    return { status: existing && existing.status === 'done' ? 'already_done' : 'busy', month: month.key };
  }

  try {
    await kpiResults.closeDuePeriods(now);
    await clientKpis.closeDuePeriods(now);
    const stillOpen = await KpiPeriodResult.countDocuments({ state: 'open', periodEnd: { $gt: month.start, $lte: now } });
    if (stillOpen) throw new Error(`${stillOpen} KPI result(s) that ended by now could not be closed yet (an automatic metric is unavailable)`);

    const { standing } = await leaderboard.freezeMonth(month, now);
    const { created: flagsCreated } = await reviewFlags.evaluateMonth(month.key, now);
    const generated = await generateReports(month, standing, now);
    const mail = await sendPendingEmployeeReports(month.key, now);

    const status = mail.retryable ? 'failed' : 'done'; // failed = the next tick retries the emails that failed
    const counts = { ranked: standing.rows.filter((r) => r.eligible).length, flagsCreated, ...generated, emailed: mail.emailed, emailFailed: mail.emailFailed };
    await MonthlyReportRun.updateOne({ _id: run._id }, {
      $set: { status, finishedAt: now, counts, ...(mail.retryable ? { error: `${mail.retryable} employee email(s) failed; retrying on the next run` } : {}) }
    });
    return { status, month: month.key, ...counts };
  } catch (err) {
    await MonthlyReportRun.updateOne({ _id: run._id }, { $set: { status: 'failed', error: String((err && err.message) || 'failed').slice(0, 300) } });
    console.error(`[monthly-reports] The run for ${month.key} failed:`, err && err.message);
    return { status: 'failed', month: month.key, error: err && err.message };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading and sending (API)
// ---------------------------------------------------------------------------------------------------------------------
async function toViews(reports) {
  const senders = new Map((await User.find({ _id: { $in: reports.filter((r) => r.sentBy).map((r) => r.sentBy) } }).select('firstName lastName').lean()).map((u) => [key(u._id), u]));
  return reports.map((r) => {
    const d = r.data || {};
    return {
      id: key(r._id), kind: r.kind, monthKey: r.monthKey, monthLabel: d.month ? d.month.label : r.monthKey, subjectName: r.subjectName,
      user: r.user ? key(r.user) : null, client: r.client ? key(r.client) : null,
      status: r.status, recipient: r.recipient || null, attempts: r.attempts || 0, error: r.error || null,
      sentAt: r.sentAt || null, sentBy: r.sentBy ? personName(senders.get(key(r.sentBy))) || 'Deleted user' : null, generatedAt: r.generatedAt,
      summary: r.kind === 'employee'
        ? { score: d.standing ? d.standing.score : null, rank: d.standing ? d.standing.rank : null, totalRanked: d.standing ? d.standing.totalRanked : 0 }
        : { completed: d.delivery ? d.delivery.completed : 0, onTimeRate: d.delivery ? d.delivery.onTimeRate : null, open: d.open ? d.open.total : 0, meetings: d.meetings ? d.meetings.length : 0 }
    };
  });
}

// Reports for one month. Client reports need reports.view (the route); employee reports also need kpis.view_all.
async function list(viewer, { month = null, kind = null } = {}) {
  const canEmployees = kpiResults.canViewAll(viewer);
  if (kind === 'employee' && !canEmployees) throw new AppError('You do not have permission to view employee reports.', 403);
  if (month) monthOf(month); // validates the key
  const kinds = kind ? [kind] : ['client', ...(canEmployees ? ['employee'] : [])];
  const months = (await MonthlyReport.distinct('monthKey', { kind: { $in: kinds } })).sort().reverse();
  const monthKey = month || months[0] || null;
  const reports = monthKey ? await MonthlyReport.find({ monthKey, kind: { $in: kinds } }).sort({ kind: 1, subjectName: 1 }).lean() : [];
  const run = monthKey ? await MonthlyReportRun.findOne({ monthKey }).lean() : null;
  return {
    months: months.map((k) => ({ key: k, label: monthOf(k).label })),
    month: monthKey,
    reports: await toViews(reports),
    run: run ? { status: run.status, finishedAt: run.finishedAt || null, error: run.error || null, counts: run.counts || null } : null,
    canSend: hasPerm(viewer, 'reports.send'),
    canSeeEmployees: canEmployees
  };
}

async function myReports(viewer) {
  return toViews(await MonthlyReport.find({ kind: 'employee', user: viewer._id }).sort({ monthKey: -1 }).limit(24).lean());
}

// own: the /api/kpis/my-reports route, which only ever serves the viewer's own employee reports
async function pdfFor(viewer, id, { own = false } = {}) {
  const r = await MonthlyReport.findById(id).lean();
  if (!r) throw new AppError('Report not found', 404);
  const mine = r.kind === 'employee' && key(r.user) === key(viewer._id);
  if (own && !mine) throw new AppError('Report not found', 404);
  if (!own && r.kind === 'employee' && !mine && !kpiResults.canViewAll(viewer)) throw new AppError('You do not have permission to view employee reports.', 403);
  const buffer = r.kind === 'employee' ? await pdf.renderEmployeeReport(r.data) : await pdf.renderClientReport(r.data);
  return { buffer, filename: filenameFor(r) };
}

// Send a client report to the client's primary contact, or re-send an employee report that failed or was skipped.
async function sendReport(viewer, id, now = new Date()) {
  const r = await MonthlyReport.findById(id).lean();
  if (!r) throw new AppError('Report not found', 404);
  if (r.status === 'sent') throw new AppError('This report has already been sent.', 409);
  if (r.status === 'sending') throw new AppError('This report is being sent right now.', 409);
  if (r.kind === 'employee' && r.status === 'pending') throw new AppError('The monthly job will email this report; it can be re-sent if that fails.', 409);

  let outcome;
  if (r.kind === 'client') {
    const client = await Client.findById(r.client).select('companyName contacts accountManager').lean();
    if (!client) throw new AppError('This client no longer exists.', 400);
    const contacts = client.contacts || [];
    const contact = contacts.find((c) => c.isPrimary && c.email) || contacts.find((c) => c.email);
    if (!contact) throw new AppError('This client has no contact with an email address. Add one to the client first.', 400);
    const manager = client.accountManager ? await User.findById(client.accountManager).select('email isActive').lean() : null;
    outcome = await deliver(r._id, now, viewer, {
      from: ['draft', 'failed'], recipient: contact.email, contactName: contact.firstName || null,
      replyTo: manager && manager.isActive && manager.email ? manager.email : null
    });
    await AuditLog.log({
      user: viewer._id, action: 'email_sent', entity: 'client', entityId: r.client,
      description: `${outcome === 'sent' ? 'Sent' : 'Tried to send'} the ${r.monthKey} monthly work report to the client's contact`
    });
  } else {
    if (!kpiResults.canViewAll(viewer)) throw new AppError('You do not have permission to send employee reports.', 403);
    const u = await User.findById(r.user).select('email isActive').lean();
    if (!u || !u.isActive || !u.email) throw new AppError('This person is inactive or has no email address.', 400);
    outcome = await deliver(r._id, now, viewer, { from: ['failed', 'skipped'], recipient: u.email });
    await AuditLog.log({
      user: viewer._id, action: 'email_sent', entity: 'user', entityId: r.user,
      description: `${outcome === 'sent' ? 'Re-sent' : 'Tried to re-send'} the ${r.monthKey} monthly performance report`
    });
  }
  if (outcome === 'busy') throw new AppError('This report is being sent right now.', 409);
  return (await toViews([await MonthlyReport.findById(id).lean()]))[0];
}

module.exports = {
  STALE_CLAIM_MS, MAX_EMAIL_ATTEMPTS, deps,
  runMonthlyReports, claimRun, generateReports, sendPendingEmployeeReports, composeEmail,
  list, myReports, pdfFor, sendReport
};

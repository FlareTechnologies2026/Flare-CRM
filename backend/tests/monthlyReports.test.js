// The monthly job and the monthly reports (services/monthlyReports) against an in-memory MongoDB with a fake email sender:
// it runs on the 1st for the month that just ended, once, freezes the leaderboard, generates employee and client reports
// (client reports stay drafts), emails employees with retries, refuses while a KPI result is still open, and the access
// rules for reading, downloading and sending. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const fx = require('./kpiFixtures');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const periods = require('../services/kpi/periods');
const monthlyReports = require('../services/monthlyReports');
const KpiMonthlyStanding = require('../models/KpiMonthlyStanding');
const PerformanceReviewFlag = require('../models/PerformanceReviewFlag');
const MonthlyReport = require('../models/MonthlyReport');
const MonthlyReportRun = require('../models/MonthlyReportRun');
const Client = require('../models/Client');
const Meeting = require('../models/Meeting');
const { PERMISSIONS } = require('../utils/permissions');

const { mongoose, mkUser, mkBoard, mkCard, mkCompletion, clearAll, models } = fx;
const { KpiAssignment, KpiPeriodResult, AuditLog, Card, Board } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init(), KpiMonthlyStanding.init(), MonthlyReport.init(), MonthlyReportRun.init(), PerformanceReviewFlag.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

let sent = [];
let failFor = new Set();
beforeEach(async () => {
  await clearAll();
  await Promise.all([KpiMonthlyStanding, PerformanceReviewFlag, MonthlyReport, MonthlyReportRun, Client, Meeting].map((M) => M.deleteMany({})));
  sent = [];
  failFor = new Set();
  monthlyReports.deps.send = async (msg) => {
    sent.push(msg);
    return failFor.has(msg.to) ? { success: false, error: 'Provider said no' } : { success: true, messageId: `m${sent.length}` };
  };
});

const NOW = new Date('2026-10-15T06:30:00Z');       // 15 Oct 2026, noon IST
const RUN = new Date('2026-10-31T20:30:00Z');       // 1 Nov 02:00 IST: the run that handles October
const OCT = periods.getPeriod('monthly', NOW);
const at = (iso) => new Date(iso);

const kpi = (actor, name) => definitions.create(actor, {
  name, description: 'Why it matters', source: 'manual', unit: 'count', direction: 'higher_is_better',
  accumulates: false, frequency: 'monthly', defaultTarget: 100, jobRole: 'social_media_manager'
}, NOW).then((r) => r.definition);
const enter = async (user, def, value) => {
  const a = await KpiAssignment.findOne({ owner: user._id, definition: def._id });
  return results.addEntry(user, a._id, { value }, NOW);
};
// Backdate a document's createdAt (timestamps make it immutable through Mongoose)
const backdate = (Model, id, date) => Model.collection.updateOne({ _id: id }, { $set: { createdAt: date } });

// Two people with KPIs, one client with a board, work and a meeting in October, one client with nothing
async function world() {
  const boss = await mkUser('boss@x.com', { role: 'superadmin', firstName: 'Bo' });
  const ann = await mkUser('ann@x.com', { jobRole: 'social_media_manager', firstName: 'Ann' });
  const ben = await mkUser('ben@x.com', { jobRole: 'social_media_manager', firstName: 'Ben' });
  const [k1, k2] = [await kpi(boss, 'Posts'), await kpi(boss, 'Replies')];
  await enter(ann, k1, 90); await enter(ann, k2, 110);
  await enter(ben, k1, 70); await enter(ben, k2, 60);

  const acme = await Client.create({ companyName: 'Acme Retail', accountManager: boss._id, contacts: [{ firstName: 'Cleo', lastName: 'Contact', email: 'cleo@acme.test', isPrimary: true }] });
  await Client.create({ companyName: 'Idle Co', contacts: [{ firstName: 'Ida', lastName: 'Idle', email: 'ida@idle.test', isPrimary: true }] });
  const board = await mkBoard({ name: 'Acme website', client: acme._id });
  await backdate(Board, board._id, at('2026-09-01T00:00:00Z'));
  await mkCompletion([ann], at('2026-10-10T06:00:00Z'), at('2026-10-12T18:00:00Z'), { board: board._id, title: 'Homepage hero' });
  await mkCompletion([ann, ben], at('2026-10-20T06:00:00Z'), at('2026-10-18T18:00:00Z'), { board: board._id, title: 'Pricing page' });
  await mkCompletion([ben], at('2026-09-20T06:00:00Z'), null, { board: board._id, title: 'September work' }); // not October
  const overdue = await mkCard(board, [ann], { title: 'Checkout copy', deadline: at('2026-10-25T18:00:00Z') });
  const upcoming = await mkCard(board, [ben], { title: 'Year-end banners', deadline: at('2026-11-10T18:00:00Z') });
  const later = await mkCard(board, [ben], { title: 'Created in November', deadline: at('2026-11-12T18:00:00Z') });
  await backdate(Card, overdue._id, at('2026-10-02T06:00:00Z'));
  await backdate(Card, upcoming._id, at('2026-10-03T06:00:00Z'));
  await backdate(Card, later._id, at('2026-11-02T06:00:00Z'));
  await Meeting.create({ title: 'Monthly review call', date: at('2026-10-14T00:00:00Z'), startTime: at('2026-10-14T06:30:00Z'), endTime: at('2026-10-14T07:00:00Z'), timezone: 'Asia/Kolkata', createdBy: boss._id, client: acme._id });
  return { boss, ann, ben, acme };
}

test('the permission exists and is grantable', () => {
  assert.ok(PERMISSIONS.includes('reports.send'));
});

test('the job runs on the 1st for the month that just ended, exactly once (and waits if a delay is configured)', async () => {
  const { ann, ben } = await world();
  const lb = require('../services/kpi/leaderboard');
  const freezesAt = lb.freezesAt;
  lb.freezesAt = (m) => new Date(m.end.getTime() + 7 * 86400000); // as with FREEZE_AFTER_DAYS = 7
  try {
    const waiting = await monthlyReports.runMonthlyReports({ now: RUN });
    assert.equal(waiting.status, 'waiting');
    assert.equal(waiting.month, '2026-10');
    assert.equal(await MonthlyReportRun.countDocuments(), 0);
  } finally { lb.freezesAt = freezesAt; }
  assert.equal(lb.FREEZE_AFTER_DAYS, 0);

  const done = await monthlyReports.runMonthlyReports({ now: RUN });
  assert.equal(done.status, 'done');
  assert.deepEqual([done.ranked, done.employeeReports, done.clientReports, done.emailed, done.emailFailed, done.flagsCreated], [2, 2, 1, 2, 0, 0]);
  assert.equal(await KpiMonthlyStanding.countDocuments({ monthKey: '2026-10' }), 1, 'the leaderboard is frozen');
  assert.equal(await KpiPeriodResult.countDocuments({ state: 'open', periodEnd: { $lte: OCT.end } }), 0, 'October results were closed first');

  // employees got their report, as a PDF; nothing went to any client
  assert.deepEqual(sent.map((m) => m.to).sort(), ['ann@x.com', 'ben@x.com']);
  for (const m of sent) {
    assert.match(m.subject, /performance report for October 2026/);
    assert.equal(m.attachments.length, 1);
    assert.equal(m.attachments[0].contentType, 'application/pdf');
    assert.equal(m.attachments[0].content.subarray(0, 5).toString(), '%PDF-');
  }
  const annMail = sent.find((m) => m.to === 'ann@x.com');
  assert.match(annMail.text, /score was 100 and you ranked #1 of 2/);
  assert.ok(!annMail.html.includes('<script'), 'escaped html');

  const again = await monthlyReports.runMonthlyReports({ now: new Date(RUN.getTime() + 60 * 60 * 1000) });
  assert.equal(again.status, 'already_done');
  assert.equal(sent.length, 2, 'nothing is sent twice');
  assert.equal(await MonthlyReport.countDocuments(), 3);

  const annReport = await MonthlyReport.findOne({ kind: 'employee', user: ann._id }).lean();
  assert.equal(annReport.status, 'sent');
  assert.equal(annReport.sentBy, null, 'sent by the job');
  assert.deepEqual([annReport.data.standing.rank, annReport.data.standing.score, annReport.data.standing.totalRanked], [1, 100, 2]);
  assert.deepEqual(annReport.data.kpis.map((k) => [k.name, k.points]), [['Posts', 90], ['Replies', 110]]);
  assert.deepEqual(annReport.data.updates, { total: 2, late: 0, kpis: 2 });
  assert.deepEqual([annReport.data.work.completed, annReport.data.work.onTime, annReport.data.work.withDeadline], [2, 1, 2]);
  const benReport = await MonthlyReport.findOne({ kind: 'employee', user: ben._id }).lean();
  assert.equal(benReport.data.standing.rank, 2);
});

test('client reports: only clients with work or meetings, open items as of month end, and they stay drafts', async () => {
  await world();
  await monthlyReports.runMonthlyReports({ now: RUN });
  const reports = await MonthlyReport.find({ kind: 'client' }).lean();
  assert.equal(reports.length, 1, 'Idle Co had nothing this month');
  const r = reports[0];
  assert.equal(r.status, 'draft');
  assert.equal(r.recipient, null);
  assert.equal(r.subjectName, 'Acme Retail');
  const d = r.data;
  assert.deepEqual([d.delivery.completed, d.delivery.onTime, d.delivery.withDeadline, d.delivery.onTimeRate], [2, 1, 2, 50]);
  assert.deepEqual(d.delivery.tasks.map((t) => t.title), ['Homepage hero', 'Pricing page']);
  assert.deepEqual([d.open.total, d.open.overdue, d.open.dueNextMonth], [2, 1, 1], 'the card created in November is not counted');
  assert.equal(d.open.overdueTasks[0].title, 'Checkout copy');
  assert.equal(d.open.dueNextTasks[0].title, 'Year-end banners');
  assert.deepEqual(d.meetings.map((m) => m.title), ['Monthly review call']);
  assert.equal(d.accountManager, 'Bo boss');
  assert.equal(JSON.stringify(d).includes('points'), false, 'no internal points in a client report');
  assert.equal(JSON.stringify(d).includes('rank'), false, 'no ranks in a client report');
});

test('failed employee emails are retried by the next runs, at most 3 attempts, then the month is done', async () => {
  await world();
  failFor = new Set(['ben@x.com']);
  const first = await monthlyReports.runMonthlyReports({ now: RUN });
  assert.equal(first.status, 'failed');
  assert.deepEqual([first.emailed, first.emailFailed], [1, 1]);
  const run = await MonthlyReportRun.findOne({ monthKey: '2026-10' }).lean();
  assert.equal(run.status, 'failed');
  assert.match(run.error, /1 employee email\(s\) failed/);

  const second = await monthlyReports.runMonthlyReports({ now: new Date(RUN.getTime() + 86400000) });
  assert.equal(second.status, 'failed');
  const third = await monthlyReports.runMonthlyReports({ now: new Date(RUN.getTime() + 2 * 86400000) });
  assert.equal(third.status, 'done', 'gives up after the third attempt');
  assert.equal(sent.filter((m) => m.to === 'ben@x.com').length, 3);
  assert.equal(sent.filter((m) => m.to === 'ann@x.com').length, 1, 'the one that worked is never re-sent');
  const ben = await MonthlyReport.findOne({ kind: 'employee', recipient: 'ben@x.com' }).lean();
  assert.deepEqual([ben.status, ben.attempts, ben.error], ['failed', 3, 'Provider said no']);
  assert.equal(await MonthlyReport.countDocuments(), 3, 'reports are generated once');
});

test('a KPI result that could not be closed stops the run (retried later); nothing is frozen', async () => {
  const { ann } = await world();
  const original = results.closeDuePeriods;
  results.closeDuePeriods = async () => ({ closed: 0, skipped: 1 }); // as if an automatic metric were unavailable
  try {
    const out = await monthlyReports.runMonthlyReports({ now: RUN });
    assert.equal(out.status, 'failed');
    assert.match(out.error, /could not be closed yet/);
    assert.equal(await KpiMonthlyStanding.countDocuments(), 0);
    assert.equal(await MonthlyReport.countDocuments(), 0);
    assert.equal(sent.length, 0);
  } finally { results.closeDuePeriods = original; }
  const retried = await monthlyReports.runMonthlyReports({ now: new Date(RUN.getTime() + 86400000) });
  assert.equal(retried.status, 'done');
  assert.ok(await MonthlyReport.exists({ kind: 'employee', user: ann._id }));
});

test('inactive people get a report but no email (skipped); it can be re-sent once they are active again', async () => {
  const { boss, ben } = await world();
  await models.User.updateOne({ _id: ben._id }, { $set: { isActive: false } });
  // Ben's results were entered while he was active; deactivated people are not on the leaderboard
  await monthlyReports.runMonthlyReports({ now: RUN });
  assert.equal(await MonthlyReport.countDocuments({ kind: 'employee', user: ben._id }), 0);

  // someone who is on the frozen leaderboard but deactivated before the reports go out
  await MonthlyReport.deleteMany({}); await MonthlyReportRun.deleteMany({}); await KpiMonthlyStanding.deleteMany({});
  await models.User.updateOne({ _id: ben._id }, { $set: { isActive: true } });
  const leaderboard = require('../services/kpi/leaderboard');
  await leaderboard.freezeMonth(OCT, RUN);
  await models.User.updateOne({ _id: ben._id }, { $set: { isActive: false } });
  sent = [];
  await monthlyReports.runMonthlyReports({ now: RUN });
  const report = await MonthlyReport.findOne({ kind: 'employee', user: ben._id }).lean();
  assert.equal(report.status, 'skipped');
  assert.equal(sent.some((m) => m.to === 'ben@x.com'), false);
  await assert.rejects(monthlyReports.sendReport(boss, report._id, RUN), /inactive or has no email/);
  await models.User.updateOne({ _id: ben._id }, { $set: { isActive: true } });
  const resent = await monthlyReports.sendReport(boss, report._id, RUN);
  assert.equal(resent.status, 'sent');
  assert.equal(resent.sentBy, 'Bo boss');
});

test('sending a client report: reports.send, to the primary contact with the account manager as reply-to, once', async () => {
  const { boss, ann, acme } = await world();
  await monthlyReports.runMonthlyReports({ now: RUN });
  sent = [];
  const report = await MonthlyReport.findOne({ kind: 'client' }).lean();
  const sender = await mkUser('sender@x.com', { permissions: ['reports.view', 'reports.send'] });

  const out = await monthlyReports.sendReport(sender, report._id, RUN);
  assert.equal(out.status, 'sent');
  assert.equal(out.recipient, 'cleo@acme.test');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'cleo@acme.test');
  assert.equal(sent[0].replyTo, 'boss@x.com');
  assert.match(sent[0].subject, /Acme Retail: monthly work report for October 2026/);
  assert.match(sent[0].text, /Hello Cleo/);
  assert.equal(sent[0].attachments[0].content.subarray(0, 5).toString(), '%PDF-');
  assert.equal(await AuditLog.countDocuments({ entity: 'client', action: 'email_sent', entityId: acme._id }), 1);
  await assert.rejects(monthlyReports.sendReport(sender, report._id, RUN), /already been sent/);

  // a pending employee report is the job's to send; a client without any contact email can't be sent
  const pending = await MonthlyReport.create({ kind: 'employee', monthKey: '2026-09', periodStart: OCT.start, periodEnd: OCT.end, user: ann._id, subjectName: 'Ann', data: {}, status: 'pending', generatedAt: RUN });
  await assert.rejects(monthlyReports.sendReport(boss, pending._id, RUN), /monthly job will email/);
  await Client.updateOne({ _id: acme._id }, { $set: { 'contacts.0.email': '' } });
  await MonthlyReport.updateOne({ _id: report._id }, { $set: { status: 'draft' } });
  await assert.rejects(monthlyReports.sendReport(sender, report._id, RUN), /no contact with an email/);
});

test('access: client reports with reports.view; employee reports need kpis.view_all; your own through /my-reports only', async () => {
  const { boss, ann, ben } = await world();
  await monthlyReports.runMonthlyReports({ now: RUN });
  const viewer = await mkUser('viewer@x.com', { permissions: ['reports.view'] });
  const manager = await mkUser('mgr@x.com', { permissions: ['reports.view', 'kpis.view_all'] });

  const limited = await monthlyReports.list(viewer, {});
  assert.equal(limited.month, '2026-10');
  assert.deepEqual(limited.reports.map((r) => r.kind), ['client']);
  assert.equal(limited.canSeeEmployees, false);
  assert.equal(limited.canSend, false);
  assert.equal(limited.run.status, 'done');
  await assert.rejects(monthlyReports.list(viewer, { kind: 'employee' }), /permission/);
  const full = await monthlyReports.list(manager, {});
  assert.deepEqual(full.reports.map((r) => r.kind).sort(), ['client', 'employee', 'employee']);
  assert.equal((await monthlyReports.list(boss, {})).canSend, true);

  const annReport = await MonthlyReport.findOne({ kind: 'employee', user: ann._id }).lean();
  const clientReport = await MonthlyReport.findOne({ kind: 'client' }).lean();
  await assert.rejects(monthlyReports.pdfFor(viewer, annReport._id), /permission/);
  const file = await monthlyReports.pdfFor(manager, annReport._id);
  assert.equal(file.buffer.subarray(0, 5).toString(), '%PDF-');
  assert.match(file.filename, /^flare-employee-report-2026-10-ann-/);
  assert.equal((await monthlyReports.pdfFor(viewer, clientReport._id)).buffer.subarray(0, 5).toString(), '%PDF-');

  assert.deepEqual((await monthlyReports.myReports(ann)).map((r) => r.monthKey), ['2026-10']);
  assert.ok(await monthlyReports.pdfFor(ann, annReport._id, { own: true }));
  await assert.rejects(monthlyReports.pdfFor(ben, annReport._id, { own: true }), /not found/);
  await assert.rejects(monthlyReports.pdfFor(ann, clientReport._id, { own: true }), /not found/);
});

test('HTTP: permissions, validation, PDF download, and the secret-protected cron endpoint', async () => {
  const { ann, ben } = await world();
  await monthlyReports.runMonthlyReports({ now: RUN });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/monthly-reports', require('../routes/monthlyReports'));
  app.use('/api/kpis', require('../routes/kpis'));
  app.use('/api/cron', require('../routes/cron'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'c'.repeat(32);
  try {
    const viewer = await mkUser('viewer@x.com', { permissions: ['reports.view'] });
    const sender = await mkUser('sender@x.com', { permissions: ['reports.view', 'reports.send'] });
    const t = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET);
    const call = (method, url, u, body, headers = {}) => fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(u ? { authorization: `Bearer ${t(u)}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const clientReport = await MonthlyReport.findOne({ kind: 'client' }).lean();
    const annReport = await MonthlyReport.findOne({ kind: 'employee', user: ann._id }).lean();

    assert.equal((await call('GET', '/monthly-reports')).status, 401);
    assert.equal((await call('GET', '/monthly-reports', ann)).status, 403, 'reports.view is required');
    assert.equal((await call('GET', '/monthly-reports?month=2026-13', viewer)).status, 400);
    assert.equal((await call('GET', '/monthly-reports?kind=other', viewer)).status, 400);
    const listed = await call('GET', '/monthly-reports', viewer);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).data.reports.length, 1);

    const pdf = await call('GET', `/monthly-reports/${clientReport._id}/pdf?disposition=inline`, viewer);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition'), /^inline; filename="flare-client-report-2026-10-acme-retail\.pdf"$/);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    assert.equal((await call('GET', `/monthly-reports/${annReport._id}/pdf`, viewer)).status, 403);

    assert.equal((await call('POST', `/monthly-reports/${clientReport._id}/send`, viewer, {})).status, 403, 'reports.send is required');
    sent = [];
    const ok = await call('POST', `/monthly-reports/${clientReport._id}/send`, sender, { to: 'attacker@evil.test' });
    assert.equal(ok.status, 200);
    assert.equal(sent[0].to, 'cleo@acme.test', 'the recipient can never be chosen by the caller');
    assert.equal((await call('POST', `/monthly-reports/${clientReport._id}/send`, sender, {})).status, 409);

    const mine = await call('GET', '/kpis/my-reports', ann);
    assert.equal(mine.status, 200);
    assert.deepEqual((await mine.json()).data.map((r) => r.id), [String(annReport._id)]);
    assert.equal((await call('GET', `/kpis/my-reports/${annReport._id}/pdf`, ann)).status, 200);
    assert.equal((await call('GET', `/kpis/my-reports/${annReport._id}/pdf`, ben)).status, 404);

    assert.equal((await call('GET', '/cron/monthly-reports')).status, 401);
    assert.equal((await call('GET', '/cron/monthly-reports', null, undefined, { authorization: 'Bearer wrong' })).status, 401);
    const tick = await call('GET', '/cron/monthly-reports', null, undefined, { authorization: `Bearer ${'c'.repeat(32)}` });
    assert.equal(tick.status, 200);
    assert.ok(['waiting', 'done', 'already_done'].includes((await tick.json()).status));
    process.env.CRON_SECRET = 'short';
    assert.equal((await call('GET', '/cron/monthly-reports', null, undefined, { authorization: 'Bearer short' })).status, 503);
  } finally {
    srv.close();
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  }
});

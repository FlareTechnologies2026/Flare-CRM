// Twice-monthly Finance expense report: the right period for each run date, content and escaping, exactly one successful
// send per period, retry after a failure, stale-claim recovery, and the secret-protected cron endpoint. In-memory
// MongoDB; the sender is stubbed so nothing is emailed. Run with: npm test
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./expensesHttp');

const Expense = require('../models/Expense');
const ExpenseReportRun = require('../models/ExpenseReportRun');
const ExpenseSettlement = require('../models/ExpenseSettlement');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const report = require('../services/expenseFinanceReport');

const realSend = report.deps.send;
let app;
let u;
let sent;
let failNext;

before(async () => {
  app = await H.start({ mount: (a) => a.use('/api/cron', require('../routes/cron')) });
  await ExpenseReportRun.init();
});
after(async () => { report.deps.send = realSend; await app.stop(); });
beforeEach(async () => {
  await Promise.all([Expense.deleteMany({}), ExpenseReportRun.deleteMany({}), ExpenseSettlement.deleteMany({}), AuditLog.deleteMany({}), User.deleteMany({})]);
  delete process.env.CRON_SECRET;
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.VIEW }),
    bob: await H.mkUser('bob@x.com', { permissions: H.VIEW })
  };
  sent = [];
  failNext = 0;
  report.deps.send = async (msg) => {
    if (failNext > 0) { failNext -= 1; return { success: false, error: 'provider said no' }; }
    sent.push(msg);
    return { success: true };
  };
});
afterEach(() => { report.deps.send = realSend; });

const at = (iso) => new Date(iso);
// 09:30 IST on the given IST date
const morning = (key) => at(`${key}T04:00:00Z`);
const exp = (who, over = {}) => H.mkExpense(who, over);

test('nothing is sent on a day that is not the 1st or 16th (IST)', async () => {
  for (const key of ['2026-10-02', '2026-10-15', '2026-10-17', '2026-10-31']) {
    assert.deepEqual(await report.runFinanceReport({ now: morning(key) }), { status: 'not_due', dateKey: key });
  }
  assert.equal(sent.length, 0);
  assert.equal(await ExpenseReportRun.countDocuments(), 0);
});

test('the run date is read in IST: 23:59 UTC on 15 Oct is already the 16th', async () => {
  assert.equal((await report.runFinanceReport({ now: at('2026-10-15T18:29:00Z') })).status, 'not_due'); // 23:59 IST on the 15th
  assert.equal((await report.runFinanceReport({ now: at('2026-10-15T18:30:00Z') })).status, 'sent'); // 00:00 IST on the 16th
  assert.match(sent[0].subject, /1 Oct 2026 to 15 Oct 2026/);
});

test('on the 16th: the 1st to the 15th; IST boundaries decide which period an expense belongs to', async () => {
  await exp(u.ann, { description: 'first moment', amount: 10, date: at('2026-09-30T18:30:00Z') }); // 1 Oct 00:00 IST
  await exp(u.ann, { description: 'last moment', amount: 20, date: at('2026-10-15T18:29:59Z') }); // 15 Oct 23:59:59 IST
  await exp(u.ann, { description: 'too early', amount: 40, date: at('2026-09-30T18:29:59Z') }); // 30 Sep 23:59:59 IST
  await exp(u.ann, { description: 'too late', amount: 80, date: at('2026-10-15T18:30:00Z') }); // 16 Oct 00:00 IST
  const res = await report.runFinanceReport({ now: morning('2026-10-16') });
  assert.deepEqual([res.status, res.expenses, res.total], ['sent', 2, 30]);
  const html = sent[0].html;
  assert.ok(html.includes('first moment') && html.includes('last moment'));
  assert.ok(!html.includes('too early') && !html.includes('too late'));
});

test('on the 1st: the 16th to the end of the previous month, across month lengths and the year boundary', async () => {
  const cases = [
    ['2026-11-01', '2026-10-31T18:29:59Z', '2026-11-01T18:30:00Z', '16 Oct 2026 to 31 Oct 2026'],
    ['2026-03-01', '2026-02-28T18:29:59Z', '2026-02-28T18:30:00Z', '16 Feb 2026 to 28 Feb 2026'],
    ['2028-03-01', '2028-02-29T18:29:59Z', '2028-02-29T18:30:00Z', '16 Feb 2028 to 29 Feb 2028'],
    ['2027-01-01', '2026-12-31T18:29:59Z', '2026-12-31T18:30:00Z', '16 Dec 2026 to 31 Dec 2026']
  ];
  for (const [run, inside, outside, label] of cases) {
    await Expense.deleteMany({}); await ExpenseReportRun.deleteMany({}); sent.length = 0;
    await exp(u.ann, { description: 'inside', amount: 5, date: at(inside) });
    await exp(u.ann, { description: 'outside', amount: 7, date: at(outside) });
    const res = await report.runFinanceReport({ now: morning(run) });
    assert.equal(res.status, 'sent', run);
    assert.equal(res.expenses, 1, run);
    assert.ok(sent[0].subject.includes(label), `${run}: ${sent[0].subject}`);
    assert.ok(sent[0].html.includes('inside') && !sent[0].html.includes('outside'), run);
  }
});

test('one consolidated email to Finance: totals, breakdowns, status labels, deleted excluded, escaped text, CSV attached', async () => {
  const settled = await exp(u.bob, { description: 'Hotel', amount: 500, category: 'Travel', date: at('2026-10-05T06:30:00Z'), settledAt: new Date() });
  const batch = await ExpenseSettlement.create({
    reference: 'STL-TEST-000009', token: 'tok-aaaaaaaaaaaaaaaa', fingerprint: 'a'.repeat(64), periodStartKey: '2026-10-01', periodEndKey: '2026-10-15',
    periodStart: at('2026-09-30T18:30:00Z'), periodEnd: at('2026-10-15T18:30:00Z'), status: 'completed', settledBy: u.boss._id, settledAt: new Date(), expenseCount: 1, grandTotal: 500, entries: []
  });
  await Expense.updateOne({ _id: settled._id }, { $set: { settlementId: batch._id } });
  await exp(u.ann, { description: '<img src=x onerror=alert(1)>', amount: 120.5, category: 'Software', date: at('2026-10-06T06:30:00Z') });
  await exp(u.ann, { description: '=SUM(A1)', amount: 30, category: 'Software', date: at('2026-10-07T06:30:00Z') });
  await exp(u.ann, { description: 'deleted one', amount: 9999, date: at('2026-10-08T06:30:00Z'), isActive: false });

  const res = await report.runFinanceReport({ now: morning('2026-10-16') });
  assert.deepEqual([res.status, res.expenses, res.total], ['sent', 3, 650.5]);
  assert.equal(sent.length, 1);
  const mail = sent[0];
  assert.equal(mail.to, 'finance@flaretechnologies.in');
  assert.ok(mail.html.includes('₹650.50'));
  assert.ok(mail.html.includes('By employee') && mail.html.includes('By category') && mail.html.includes('By status'));
  assert.ok(mail.html.includes('Una ann') && mail.html.includes('Una bob'));
  assert.ok(mail.html.includes('Settled (STL-TEST-000009)') && mail.html.includes('Outstanding'));
  assert.ok(!mail.html.includes('deleted one') && !mail.html.includes('9,999'));
  assert.ok(mail.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!mail.html.includes('<img src=x'));
  assert.equal(mail.attachments.length, 1);
  assert.equal(mail.attachments[0].filename, 'expenses-2026-10-01_2026-10-15.csv');
  const csv = mail.attachments[0].content.toString('utf8');
  assert.ok(csv.includes(`"'=SUM(A1)"`), 'formulas are neutralised in the CSV');
  assert.equal(csv.split('\r\n').length, 4); // header + 3 lines
  assert.ok(!csv.includes('receipt'));
});

test('two runs for the same period send exactly one successful email', async () => {
  await exp(u.ann, { date: at('2026-10-06T06:30:00Z') });
  const results = await Promise.all([1, 2, 3, 4].map(() => report.runFinanceReport({ now: morning('2026-10-16') })));
  assert.equal(results.filter((r) => r.status === 'sent').length, 1);
  assert.ok(results.filter((r) => r.status !== 'sent').every((r) => r.status === 'already_sent_or_in_progress'));
  assert.equal((await report.runFinanceReport({ now: at('2026-10-16T09:00:00Z') })).status, 'already_sent_or_in_progress');
  assert.equal(sent.length, 1);
  const run = await ExpenseReportRun.findOne({});
  assert.deepEqual([run.status, run.periodKey, run.expenseCount], ['sent', '2026-10-01_2026-10-15', 1]);
});

test('a failed send is recorded (no personal data) and retried on the next tick, then sent once', async () => {
  await exp(u.ann, { date: at('2026-10-06T06:30:00Z') });
  failNext = 1;
  assert.equal((await report.runFinanceReport({ now: morning('2026-10-16') })).status, 'failed');
  let run = await ExpenseReportRun.findOne({});
  assert.equal(run.status, 'failed');
  assert.equal(run.error, 'provider said no');
  assert.equal(sent.length, 0);

  assert.equal((await report.runFinanceReport({ now: at('2026-10-16T05:00:00Z') })).status, 'sent');
  run = await ExpenseReportRun.findOne({});
  assert.deepEqual([run.status, run.attempts], ['sent', 2]);
  assert.equal(run.error, undefined);
  assert.equal((await report.runFinanceReport({ now: at('2026-10-16T06:00:00Z') })).status, 'already_sent_or_in_progress');
  assert.equal(sent.length, 1);
});

test('a stale "sending" claim is recoverable, a fresh one is left alone', async () => {
  const now = morning('2026-10-16');
  await ExpenseReportRun.create({ periodKey: '2026-10-01_2026-10-15', periodStartKey: '2026-10-01', periodEndKey: '2026-10-15', status: 'sending', attempts: 1, claimedAt: new Date(now.getTime() - 60 * 1000) });
  assert.equal((await report.runFinanceReport({ now })).status, 'already_sent_or_in_progress');
  assert.equal(sent.length, 0);
  const later = new Date(now.getTime() + report.STALE_CLAIM_MS + 1000);
  assert.equal((await report.runFinanceReport({ now: later })).status, 'sent');
  assert.equal(sent.length, 1);
});

test('a period with no expenses still produces one report that says so', async () => {
  assert.equal((await report.runFinanceReport({ now: morning('2026-10-16') })).status, 'sent');
  assert.ok(sent[0].html.includes('No expenses in this period'));
});

test('the cron endpoint: disabled without a strong secret, 401 for a wrong one, 200 with the right one', async () => {
  const call = (secret, auth) => app.api('GET', '/cron/expense-finance-report', null, undefined, auth === undefined ? { authorization: `Bearer ${secret}` } : auth);
  assert.equal((await call('x'.repeat(32))).status, 503); // no secret configured
  process.env.CRON_SECRET = 'short';
  assert.equal((await call('short')).status, 503); // too short
  process.env.CRON_SECRET = 's'.repeat(32);
  assert.equal((await call('w'.repeat(32))).status, 401);
  assert.equal((await call('s'.repeat(31))).status, 401);
  assert.equal((await app.api('GET', '/cron/expense-finance-report', null)).status, 401);
  const ok = await call('s'.repeat(32));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.success, true);
  assert.ok(['not_due', 'sent', 'already_sent_or_in_progress'].includes(ok.body.status));
});

test('the cron endpoint returns non-200 when the send fails, so the workflow run goes red', async () => {
  process.env.CRON_SECRET = 's'.repeat(32);
  // force a due day with a real endpoint call by making the clock-independent path fail: the service is exercised
  // directly above; here we only check the HTTP mapping of a failed result.
  const original = report.runFinanceReport;
  const svc = require('../services/expenseFinanceReport');
  svc.runFinanceReport = async () => ({ status: 'failed', period: '2026-10-01_2026-10-15' });
  try {
    const res = await app.api('GET', '/cron/expense-finance-report', null, undefined, { authorization: `Bearer ${'s'.repeat(32)}` });
    assert.equal(res.status, 500);
    assert.equal(res.body.success, false);
  } finally { svc.runFinanceReport = original; }
});

test('manual recovery is superadmin-only, sends the latest completed period once, and is audited', async () => {
  await exp(u.ann, { date: new Date(Date.now() - 20 * 24 * 3600 * 1000) });
  assert.equal((await app.api('POST', '/expenses/finance-reports/send', u.ann, {})).status, 403);
  const first = await app.api('POST', '/expenses/finance-reports/send', u.boss, {});
  assert.equal(first.status, 200);
  assert.equal(first.body.data.status, 'sent');
  const second = await app.api('POST', '/expenses/finance-reports/send', u.boss, {});
  assert.equal(second.body.data.status, 'already_sent_or_in_progress');
  assert.equal(sent.length, 1);
  const status = await app.api('GET', '/expenses/finance-reports', u.boss);
  assert.equal(status.body.data.recipient, 'finance@flaretechnologies.in');
  assert.equal(status.body.data.runs[0].status, 'sent');
  assert.ok(await AuditLog.findOne({ 'metadata.kind': 'finance_report' }));
});

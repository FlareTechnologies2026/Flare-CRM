// Twice-monthly consolidated expense report to Finance: on the 1st (16th to the end of last month) and on the 16th (1st to
// the 15th), in IST. Correctness never depends on when the scheduler starts: the period's row in ExpenseReportRun is
// claimed before sending, so a repeated or overlapping run cannot send a second report, and a failed or stuck one is
// retried by the next run. Modelled on services/leadDigests.js.
const Expense = require('../models/Expense');
const ExpenseReportRun = require('../models/ExpenseReportRun');
const { sendEmail } = require('../utils/emailService');
const { renderFinanceReport, personName } = require('../utils/expenseEmails');
const { financePeriodDueOn, lastCompletedPeriod } = require('../utils/expensePeriods');
const { todayKey } = require('../utils/istDate');

// Not a secret. A constant for now; it can move to Settings later without changing the callers.
const FINANCE_REPORT_RECIPIENT = 'finance@flaretechnologies.in';
const STALE_CLAIM_MS = 10 * 60 * 1000;

// Mutable on purpose so tests can swap the sender.
const deps = { send: sendEmail };

// Returns the run row when this caller may send, or null when the report is already sent or being sent.
async function claim(period, now) {
  const key = { periodKey: period.key };
  try {
    return await ExpenseReportRun.create({ ...key, periodStartKey: period.startKey, periodEndKey: period.endKey, status: 'sending', attempts: 1, claimedAt: now });
  } catch (err) {
    if (err.code !== 11000) throw err;
  }
  // A failed row is retaken; a row stuck in "sending" (the worker died) is retaken after 10 minutes; a sent one never.
  return ExpenseReportRun.findOneAndUpdate(
    { ...key, $or: [{ status: 'failed' }, { status: 'sending', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { status: 'sending', claimedAt: now }, $inc: { attempts: 1 }, $unset: { error: 1 } },
    { new: true }
  );
}

async function loadRows(period) {
  const expenses = await Expense.find({ isActive: true, date: { $gte: period.start, $lt: period.end } })
    .select('-receipt')
    .populate('paidBy', 'firstName lastName')
    .populate('settlementId', 'reference')
    .sort({ date: 1, _id: 1 })
    .lean();
  return expenses.map((e) => ({
    date: e.date,
    employee: personName(e.paidBy),
    category: e.category,
    description: e.description,
    amount: e.amount,
    settled: !!e.settledAt,
    reference: e.settlementId ? e.settlementId.reference : null
  }));
}

/**
 * Sends the Finance report that is due today (IST), once. Returns { status, ... } where status is one of:
 * not_due, sent, already_sent_or_in_progress, failed.
 * `manual` (superadmin recovery) sends the most recent completed period instead of waiting for the 1st or 16th; it still
 * goes through the same claim, so it can never produce a second successful report.
 */
async function runFinanceReport({ now = new Date(), manual = false } = {}) {
  const today = todayKey(now);
  const period = manual ? lastCompletedPeriod(today) : financePeriodDueOn(today);
  if (!period) return { status: 'not_due', dateKey: today };

  const row = await claim(period, now);
  if (!row) return { status: 'already_sent_or_in_progress', period: period.key };

  try {
    const mail = renderFinanceReport({ period, rows: await loadRows(period) });
    const result = await deps.send({
      to: FINANCE_REPORT_RECIPIENT,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      attachments: [{ filename: mail.csvFilename, content: Buffer.from(mail.csv, 'utf8'), contentType: 'text/csv' }]
    });
    if (result && result.success === false) throw new Error(result.error || 'send failed');
    await ExpenseReportRun.updateOne({ _id: row._id }, { $set: { status: 'sent', sentAt: new Date(), expenseCount: mail.count, grandTotal: mail.total }, $unset: { error: 1 } });
    return { status: 'sent', period: period.key, expenses: mail.count, total: mail.total };
  } catch (err) {
    await ExpenseReportRun.updateOne({ _id: row._id }, { $set: { status: 'failed', error: String(err.message || 'send failed').slice(0, 300) } });
    console.error('[expense-finance-report] Send failed for period', period.key); // no personal data in the log
    return { status: 'failed', period: period.key };
  }
}

const recentRuns = (limit = 6) => ExpenseReportRun.find({}).sort({ periodKey: -1 }).limit(limit).lean();

module.exports = { FINANCE_REPORT_RECIPIENT, STALE_CLAIM_MS, deps, runFinanceReport, recentRuns, claim };

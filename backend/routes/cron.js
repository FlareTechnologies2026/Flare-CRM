const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const broadcasts = require('../services/broadcasts');
const kpiResults = require('../services/kpi/results');
const leadDigests = require('../services/leadDigests');
const financeReport = require('../services/expenseFinanceReport');
const leaves = require('../services/leaves');
const leaveNotifications = require('../services/leaveNotifications');
const attendanceRetention = require('../services/attendanceRetention');
const attendance = require('../services/attendance');
const monthlyReports = require('../services/monthlyReports');
const kpiReminders = require('../services/kpi/reminders');
const clientKpis = require('../services/clientKpis');
const trelloSync = require('../services/trello/sync');
const trelloConfig = require('../services/trello/config');

// Compared in constant time (timingSafeEqual); with no strong secret configured the endpoints are disabled.
function authorised(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false; // never run open: no strong secret = disabled
  const given = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// Scheduler tick for broadcasts. Authenticated by a shared secret (NOT the user session), so this is the
// only gate. The app's own scheduler (services/broadcastScheduler.js) runs this every minute; this endpoint is kept
// for a manual tick and is safe to call at the same time (sends are claimed with a lease).
router.get('/broadcasts', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });

  try {
    const { handled } = await broadcasts.processDue();
    res.json({ success: true, handled: handled.length });
  } catch (err) {
    console.error('Broadcast scheduler tick failed:', err);
    res.status(500).json({ success: false, message: 'Scheduler tick failed' });
  }
});

// Daily KPI tick (00:30 IST, see .github/workflows/kpi-period-close.yml): creates this period's results for every
// active assignment, then freezes the periods that have ended. Idempotent: a second run changes nothing.
router.get('/kpis', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });

  try {
    const now = new Date();
    const { created } = await kpiResults.ensureCurrentPeriods(now);
    const { closed } = await kpiResults.closeDuePeriods(now);
    const { closed: clientClosed } = await clientKpis.closeDuePeriods(now); // client KPIs share the same periods
    res.json({ success: true, created, closed, clientClosed });
  } catch (err) {
    console.error('KPI period job failed:', err);
    res.status(500).json({ success: false, message: 'KPI period job failed' });
  }
});

// Morning lead emails (09:00 IST, see .github/workflows/lead-digests.yml): the CEO summary and one digest per owner.
// Idempotent and retry-safe: each email is claimed in DigestRun before it is sent, so a repeat run sends nothing that
// already went out, and a failed one is retried. Does nothing before 09:00 IST or after 12:00 IST.
router.get('/lead-digests', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });

  try {
    const result = await leadDigests.runLeadDigests();
    if (result.status === 'too_late') console.warn('[lead-digests] Past 12:00 IST: not retrying today');
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('Lead digest job failed:', err.message);
    res.status(500).json({ success: false, message: 'Lead digest job failed' });
  }
});

// Twice-monthly Finance expense report (see .github/workflows/expense-finance-report.yml): on the 1st and 16th (IST) it
// sends ONE consolidated email to Finance. On any other day it does nothing. Idempotent and retry-safe through the
// ExpenseReportRun claim. A failed send returns 500 so the workflow run goes red and the next tick retries.
router.get('/expense-finance-report', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });

  try {
    const result = await financeReport.runFinanceReport();
    if (result.status === 'failed') {
      return res.status(500).json({ success: false, message: 'Expense report could not be sent; it will be retried', ...result });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('Expense finance report job failed:', err.message);
    res.status(500).json({ success: false, message: 'Expense finance report job failed' });
  }
});

// Leave tick (every 15 minutes, see .github/workflows/leave-tick.yml): expires Pending leave per the leave policy, emails the
// applicants, then sends or retries every waiting leave email. Idempotent: expiry is a conditional update on Pending and every
// email is claimed in LeaveNotification before it is sent, so a repeated or overlapping run changes and sends nothing twice.
router.get('/leaves', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });

  try {
    const now = new Date();
    const expired = await leaves.expirePending({ now });
    for (const leave of expired) await leaveNotifications.notify({ event: 'expired', leave });
    const emails = await leaveNotifications.processDue(now);
    // Stores the automatic check-out once the working day has ended. Its failure never fails the leave tick.
    const autoCheckOut = await attendance.closeOpenDays(now).catch((err) => {
      console.error('Attendance automatic check-out failed:', err.message);
      return { status: 'failed' };
    });
    // Off unless ATTENDANCE_LOCATION_CLEANUP=true. Its failure is logged and never fails the leave tick.
    const locations = await attendanceRetention.clearOldLocations({ now }).catch((err) => {
      console.error('Attendance location clean-up failed:', err.message);
      return { status: 'failed' };
    });
    res.json({ success: true, expired: expired.length, emails, autoCheckOut, ...(locations.status === 'off' ? {} : { attendanceLocations: locations }) });
  } catch (err) {
    console.error('Leave tick failed:', err.message);
    res.status(500).json({ success: false, message: 'Leave tick failed' });
  }
});

// Monthly job (02:00 IST daily, see .github/workflows/monthly-reports.yml): on the 1st it freezes last month's
// leaderboard, raises review flags, generates the employee and client reports and emails each employee theirs (client
// reports wait as drafts for a person to send). On any other day it finds the month done and does nothing. Idempotent and
// retry-safe through the MonthlyReportRun claim. A failed run returns 500 so the workflow goes red; the next tick retries.
router.get('/monthly-reports', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });

  try {
    const result = await monthlyReports.runMonthlyReports();
    if (result.status === 'failed') {
      return res.status(500).json({ success: false, message: 'Monthly reports did not complete; they will be retried', status: result.status, month: result.month });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('Monthly reports job failed:', err.message);
    res.status(500).json({ success: false, message: 'Monthly reports job failed' });
  }
});

// KPI reminders (09:15 IST, retried until noon, see .github/workflows/kpi-reminders.yml): each owner's nudge about KPIs
// due soon, stale or off track, and on Mondays the managers' weekly digest. Idempotent: every email is claimed in
// KpiNotice before it is sent and a reason is never repeated. Does nothing before 09:00 IST or after 12:00 IST.
router.get('/kpi-reminders', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });

  try {
    const result = await kpiReminders.runKpiReminders();
    const failed = result.status === 'ran' && (result.owners.failed || result.managers.failed);
    res.status(failed ? 500 : 200).json({ success: !failed, ...result });
  } catch (err) {
    console.error('KPI reminders job failed:', err.message);
    res.status(500).json({ success: false, message: 'KPI reminders job failed' });
  }
});

// Trello sync: repairs what the webhooks missed. The app's own scheduler (services/trello/scheduler.js) runs this at 23:45
// IST; this endpoint is kept for a manual run. Idempotent: a second run changes nothing, and a call during a run joins it.
// A board with a problem returns 500; the other boards are still synced.
router.get('/trello-sync', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ success: false, message: 'Scheduler is not configured (CRON_SECRET missing or too short)' });
  }
  if (!authorised(req)) return res.status(401).json({ success: false, message: 'Unauthorized' });
  if (!trelloConfig.enabled()) return res.status(503).json({ success: false, message: 'Trello sync is off' });

  try {
    const result = await trelloSync.reconcile();
    const failed = result.boardsWithProblems > 0;
    res.status(failed ? 500 : 200).json({ success: !failed, ...result });
  } catch (err) {
    console.error('Trello sync job failed:', trelloSync.shortError(err));
    res.status(500).json({ success: false, message: 'Trello sync job failed' });
  }
});

module.exports = router;

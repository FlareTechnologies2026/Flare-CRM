const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const broadcasts = require('../services/broadcasts');
const kpiResults = require('../services/kpi/results');
const leadDigests = require('../services/leadDigests');
const financeReport = require('../services/expenseFinanceReport');

// Compared in constant time (timingSafeEqual); with no strong secret configured the endpoints are disabled.
function authorised(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false; // never run open: no strong secret = disabled
  const given = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// Scheduler tick for broadcasts. Authenticated by a shared secret (NOT the user session), so this is the
// only gate. Called every few minutes by .github/workflows/broadcast-scheduler.yml.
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
    res.json({ success: true, created, closed });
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

module.exports = router;

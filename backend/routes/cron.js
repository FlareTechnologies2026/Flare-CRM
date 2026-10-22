const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const broadcasts = require('../services/broadcasts');
const kpiResults = require('../services/kpi/results');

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

module.exports = router;

const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const broadcasts = require('../services/broadcasts');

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

module.exports = router;

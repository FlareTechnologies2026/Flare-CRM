const express = require('express');
const router = express.Router();
const { verifySignature, applyEvent } = require('../services/resendEvents');

// Resend delivery events (delivered / delayed / bounced / complained). Not session-authenticated: the Svix
// signature (RESEND_WEBHOOK_SECRET) is the only gate. The body must stay raw for the signature to verify, so this
// router is mounted before the JSON body parser in server.js.
router.post('/resend', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    return res.status(503).json({ success: false, message: 'Webhook not configured (RESEND_WEBHOOK_SECRET missing)' });
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  const ok = verifySignature({
    secret,
    id: req.headers['svix-id'],
    timestamp: req.headers['svix-timestamp'],
    signature: req.headers['svix-signature'],
    rawBody
  });
  if (!ok) return res.status(400).json({ success: false, message: 'Invalid signature' });

  let event;
  try { event = JSON.parse(rawBody); } catch (e) { return res.status(400).json({ success: false, message: 'Invalid payload' }); }

  try {
    const result = await applyEvent({ eventId: req.headers['svix-id'], event });
    res.status(200).json({ success: true, result });
  } catch (err) {
    console.error('Resend webhook failed:', err.message);
    res.status(500).json({ success: false, message: 'Could not process event' }); // Resend will retry
  }
});

module.exports = router;

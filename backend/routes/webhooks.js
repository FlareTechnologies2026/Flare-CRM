const express = require('express');
const router = express.Router();
const { handleSnsRequest } = require('../services/sesEvents');
const { trelloWebhookLimiter } = require('../middleware/rateLimiter');
const trelloConfig = require('../services/trello/config');
const trelloSync = require('../services/trello/sync');

// Amazon SES delivery events (delivered / delayed / bounced / complained), delivered by an SNS HTTPS subscription.
// Not session-authenticated: the SNS signature, checked against SES_SNS_TOPIC_ARN, is the only gate. SNS posts
// text/plain and the signature covers the exact body, so it stays raw; this router is mounted before the JSON body
// parser in server.js.
router.post('/ses', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  try {
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const out = await handleSnsRequest({ rawBody, messageTypeHeader: req.headers['x-amz-sns-message-type'] });
    res.status(out.status).json(out.body);
  } catch (err) {
    console.error('SES webhook failed:', err.message);
    res.status(500).json({ success: false, message: 'Could not process event' }); // SNS will retry
  }
});

// Trello card events. Not session-authenticated: the signature (TRELLO_API_SECRET) is the only gate. 404 while the sync is
// off. Trello sends HEAD once, when a webhook is created, and expects 200.
router.use('/trello', trelloWebhookLimiter, (req, res, next) => (trelloConfig.enabled() ? next() : res.status(404).json({ success: false, message: 'Not found' })));
router.head('/trello', (req, res) => res.status(200).end());
router.post('/trello', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!trelloConfig.validSignature(rawBody, req.headers['x-trello-webhook'])) return res.status(401).json({ success: false, message: 'Unauthorized' });

  // Answer first: Trello only needs to know it arrived, and it gives up on webhooks that keep failing. Anything that goes
  // wrong after this is repaired by the daily sync.
  res.status(200).json({ success: true });
  let payload;
  try { payload = JSON.parse(rawBody.toString('utf8')); } catch { return console.error('[trello] Webhook body was not JSON'); }
  return trelloSync.handleEvent(payload).catch((err) => console.error('[trello] Webhook failed:', trelloSync.shortError(err)));
});

module.exports = router;

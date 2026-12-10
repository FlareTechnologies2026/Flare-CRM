const express = require('express');
const router = express.Router();
const { handleSnsRequest } = require('../services/sesEvents');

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

module.exports = router;

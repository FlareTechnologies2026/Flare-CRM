// Whether the sync is on, and the webhook's address and signature check.
const crypto = require('crypto');

// Read on every call, so tests can switch the feature on and off
const enabled = () => process.env.TRELLO_SYNC_ENABLED === 'true';

// The address Trello calls. It is part of every signature, so it comes from configuration, never from a request.
const callbackUrl = () => {
  if (process.env.TRELLO_WEBHOOK_URL) return process.env.TRELLO_WEBHOOK_URL;
  return process.env.APP_URL ? `${process.env.APP_URL.replace(/\/+$/, '')}/api/webhooks/trello` : null;
};

// X-Trello-Webhook = base64(HMAC-SHA1(secret, raw body + callback URL))
function validSignature(rawBody, header) {
  const secret = process.env.TRELLO_API_SECRET;
  const url = callbackUrl();
  if (!secret || !url || typeof header !== 'string') return false;
  const expected = Buffer.from(crypto.createHmac('sha1', secret).update(rawBody).update(url).digest('base64'));
  const given = Buffer.from(header);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

module.exports = { enabled, callbackUrl, validSignature };

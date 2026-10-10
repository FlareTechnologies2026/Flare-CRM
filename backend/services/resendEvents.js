const crypto = require('crypto');
const BroadcastDelivery = require('../models/BroadcastDelivery');

// Delivery confirmations from Resend. Resend signs webhooks with Svix; nothing is trusted until the signature
// checks out. Events can arrive late, out of order and more than once, so applying one is idempotent (keyed by the
// event id) and a status only ever moves "forward" (a bounce is never overwritten by an earlier-looking delivery).

const TOLERANCE_SECONDS = 5 * 60;

// Resend event type -> the delivery status it confirms. Opened/clicked are deliberately NOT here: open/click
// tracking is not enabled for these emails, so such events are ignored rather than shown.
const EVENT_STATUS = {
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'delayed',
  'email.bounced': 'bounced',
  'email.complained': 'complained'
};
const RANK = { delayed: 1, delivered: 2, complained: 3, bounced: 4 };

// Verifies a Svix signature: HMAC-SHA256 over `${id}.${timestamp}.${rawBody}` with the base64 secret.
function verifySignature({ secret, id, timestamp, signature, rawBody, now = Date.now() }) {
  if (!secret || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > TOLERANCE_SECONDS) return false;
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  const expected = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest();
  // header looks like "v1,base64sig v1,base64sig2"
  return String(signature).split(' ').some((part) => {
    const [version, sig] = part.split(',');
    if (version !== 'v1' || !sig) return false;
    const given = Buffer.from(sig, 'base64');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

/**
 * Applies one verified event. Returns what happened: 'applied' | 'duplicate' | 'ignored' | 'unknown-email'.
 * `eventId` is the Svix message id (the same value on every re-delivery of the same event).
 */
async function applyEvent({ eventId, event }) {
  const type = event && event.type;
  const providerId = event && event.data && event.data.email_id;
  const status = EVENT_STATUS[type];
  if (!status || !providerId) return 'ignored';

  const row = await BroadcastDelivery.findOne({ providerId }).select('deliveryStatus events').lean();
  if (!row) return 'unknown-email'; // not one of ours (or not recorded yet): acknowledge, don't retry forever
  if ((row.events || []).some((e) => e.eventId === eventId)) return 'duplicate';

  const at = new Date((event.created_at && !isNaN(new Date(event.created_at)) ? event.created_at : Date.now()));
  const bounceDetail = event.data && event.data.bounce && event.data.bounce.type ? String(event.data.bounce.type).slice(0, 100) : undefined;
  const moves = !row.deliveryStatus || RANK[status] > RANK[row.deliveryStatus];

  // The $ne guard makes the insert atomic: two simultaneous deliveries of the same event can't both add it.
  const res = await BroadcastDelivery.updateOne(
    { _id: row._id, 'events.eventId': { $ne: eventId } },
    {
      $push: { events: { $each: [{ eventId, type: status, at, detail: bounceDetail }], $slice: -20 } },
      ...(moves ? { $set: { deliveryStatus: status, ...(status === 'delivered' ? { deliveredAt: at } : {}) } } : {})
    }
  );
  return res.modifiedCount ? 'applied' : 'duplicate';
}

module.exports = { verifySignature, applyEvent, EVENT_STATUS };

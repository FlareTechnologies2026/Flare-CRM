const crypto = require('crypto');
const BroadcastDelivery = require('../models/BroadcastDelivery');

// Delivery confirmations from Amazon SES, published by the configuration set to an SNS topic and delivered to
// POST /api/webhooks/ses. Nothing is trusted until the SNS signature checks out. Events can arrive late, out of
// order and more than once, so applying one is idempotent (keyed by the SNS message id) and a status only ever
// moves "forward" (a bounce is never overwritten by an earlier-looking delivery).
// Open/click tracking is not enabled, so such events (and every other type) are ignored rather than shown.

const RANK = { delayed: 1, delivered: 2, complained: 3, bounced: 4 };
const FETCH_TIMEOUT_MS = 5000;
const CERT_CACHE_MAX = 20;
const MESSAGE_TYPES = ['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'];
const NOTIFICATION_KEYS = ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'];
const CONFIRMATION_KEYS = ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];

class WebhookError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const reject = (message) => { throw new WebhookError(400, message); };

// arn:aws:sns:<region>:<account>:<topic>
function topicRegion(arn) {
  const parts = String(arn || '').split(':');
  return parts.length >= 6 && parts[0] === 'arn' && parts[2] === 'sns' && /^[a-z0-9-]+$/.test(parts[3]) ? parts[3] : null;
}

// Only https://sns.<region of the topic>.amazonaws.com/... with no credentials and no custom port is ever fetched,
// so the webhook cannot be used to make this server request arbitrary URLs.
function isSnsUrl(value, region, { pem = false } = {}) {
  let u;
  try { u = new URL(String(value)); } catch (e) { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  if (!/^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(u.hostname) || u.hostname !== `sns.${region}.amazonaws.com`) return false;
  return pem ? u.pathname.endsWith('.pem') : true;
}

async function fetchWithTimeout(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error' });
  if (!res.ok) throw new Error(`SNS request failed with HTTP ${res.status}`);
  return res.text();
}

const certCache = new Map();
let certFetcher = fetchWithTimeout;
/** Test seam only: replaces how signing certificates are fetched (e.g. return a public key PEM). */
function setCertFetcher(fn) {
  certFetcher = fn || fetchWithTimeout;
  certCache.clear();
}

async function getCert(url) {
  if (certCache.has(url)) return certCache.get(url);
  const pem = await certFetcher(url);
  if (certCache.size >= CERT_CACHE_MAX) certCache.delete(certCache.keys().next().value);
  certCache.set(url, pem);
  return pem;
}

function stringToSign(body) {
  const keys = body.Type === 'Notification' ? NOTIFICATION_KEYS : CONFIRMATION_KEYS;
  let out = '';
  for (const key of keys) {
    if (body[key] === undefined || body[key] === null) {
      if (key === 'Subject') continue; // the only optional field
      reject('Invalid message');
    }
    out += `${key}\n${body[key]}\n`;
  }
  return out;
}

async function verifySignature(body, region) {
  if (!isSnsUrl(body.SigningCertURL, region, { pem: true })) reject('Invalid signing certificate URL');
  const algorithm = { 1: 'RSA-SHA1', 2: 'RSA-SHA256' }[String(body.SignatureVersion)];
  if (!algorithm) reject('Unsupported signature version');
  if (typeof body.Signature !== 'string' || !body.Signature) reject('Invalid signature');
  const pem = await getCert(body.SigningCertURL);
  let ok = false;
  try {
    ok = crypto.createVerify(algorithm).update(stringToSign(body), 'utf8').verify(pem, body.Signature, 'base64');
  } catch (e) {
    if (e instanceof WebhookError) throw e;
    ok = false;
  }
  if (!ok) reject('Invalid signature');
}

const validDate = (v) => (v && !isNaN(new Date(v)) ? new Date(v) : null);
const clip = (v) => (v == null || v === '' ? undefined : String(v).slice(0, 100));

// SES event (the parsed SNS Message) -> what it means for one delivery row, or null if it is not one we track.
function mapSesEvent(event, snsTimestamp) {
  const type = event && (event.eventType || event.notificationType);
  const mail = (event && event.mail) || {};
  let status;
  let nested;
  let detail;
  if (type === 'Delivery') {
    status = 'delivered';
    nested = event.delivery;
  } else if (type === 'DeliveryDelay') {
    status = 'delayed';
    nested = event.deliveryDelay;
    detail = clip(nested && nested.delayType);
  } else if (type === 'Bounce') {
    status = 'bounced';
    nested = event.bounce;
    detail = nested ? clip([nested.bounceType, nested.bounceSubType].filter(Boolean).join('/')) : undefined;
  } else if (type === 'Complaint') {
    status = 'complained';
    nested = event.complaint;
    detail = clip(nested && nested.complaintFeedbackType);
  } else {
    return null;
  }
  const at = validDate(nested && nested.timestamp) || validDate(mail.timestamp) || validDate(snsTimestamp) || new Date();
  return { providerId: mail.messageId ? String(mail.messageId) : null, status, at, detail };
}

/**
 * Applies one verified delivery event. Returns 'applied' | 'duplicate' | 'ignored' | 'unknown-email'.
 * `eventId` is the SNS message id (the same value on every re-delivery of the same notification).
 */
async function applyDeliveryEvent({ eventId, providerId, status, at, detail }) {
  if (!RANK[status] || !providerId || !eventId) return 'ignored';

  const row = await BroadcastDelivery.findOne({ providerId }).select('deliveryStatus events').lean();
  if (!row) return 'unknown-email'; // not one of ours (or not recorded yet): acknowledge, don't retry forever
  if ((row.events || []).some((e) => e.eventId === eventId)) return 'duplicate';

  const when = validDate(at) || new Date();
  const moves = !row.deliveryStatus || RANK[status] > RANK[row.deliveryStatus];

  // The $ne guard makes the insert atomic: two simultaneous deliveries of the same event can't both add it.
  const res = await BroadcastDelivery.updateOne(
    { _id: row._id, 'events.eventId': { $ne: eventId } },
    {
      $push: { events: { $each: [{ eventId, type: status, at: when, detail }], $slice: -20 } },
      ...(moves ? { $set: { deliveryStatus: status, ...(status === 'delivered' ? { deliveredAt: when } : {}) } } : {})
    }
  );
  return res.modifiedCount ? 'applied' : 'duplicate';
}

/**
 * Handles one SNS HTTP request. Returns { status, body } for the route to send; throws only on unexpected
 * failures (the route answers 500 and SNS retries).
 */
async function handleSnsRequest({ rawBody, messageTypeHeader }) {
  const topicArn = process.env.SES_SNS_TOPIC_ARN;
  if (!topicArn) return { status: 503, body: { success: false, message: 'Webhook not configured (SES_SNS_TOPIC_ARN missing)' } };

  try {
    let body;
    try { body = JSON.parse(rawBody); } catch (e) { reject('Invalid payload'); }
    if (!body || typeof body !== 'object') reject('Invalid payload');
    if (!MESSAGE_TYPES.includes(body.Type) || messageTypeHeader !== body.Type) reject('Invalid message type');
    // Checked before any certificate is fetched: messages for other topics are refused outright.
    if (body.TopicArn !== topicArn) reject('Unknown topic');
    const region = topicRegion(body.TopicArn);
    if (!region) reject('Unknown topic');

    await verifySignature(body, region);

    if (body.Type === 'SubscriptionConfirmation') {
      if (!isSnsUrl(body.SubscribeURL, region)) reject('Invalid subscribe URL');
      await fetchWithTimeout(body.SubscribeURL);
      console.log('SES webhook: SNS subscription confirmed');
      return { status: 200, body: { success: true, result: 'subscribed' } };
    }
    if (body.Type === 'UnsubscribeConfirmation') return { status: 200, body: { success: true, result: 'ignored' } };

    let event;
    try { event = JSON.parse(body.Message); } catch (e) { return { status: 200, body: { success: true, result: 'ignored' } }; }
    const mapped = mapSesEvent(event, body.Timestamp);
    if (!mapped) return { status: 200, body: { success: true, result: 'ignored' } };
    const result = await applyDeliveryEvent({ eventId: String(body.MessageId), ...mapped });
    return { status: 200, body: { success: true, result } };
  } catch (err) {
    if (err instanceof WebhookError) return { status: err.status, body: { success: false, message: err.message } };
    throw err;
  }
}

module.exports = { handleSnsRequest, applyDeliveryEvent, mapSesEvent, setCertFetcher, isSnsUrl };

const mongoose = require('mongoose');
const Broadcast = require('../models/Broadcast');
const BroadcastDelivery = require('../models/BroadcastDelivery');
const { mergeText } = require('../utils/broadcastEmail');

// Email history for a Lead or an Investor, built from the delivery rows broadcasts already write (one row per
// recipient per broadcast), so there is a single source of truth and nothing can drift. Only real records are
// shown: broadcasts sent before delivery tracking existed appear with the status that was recorded then ("Sent"),
// never a delivery confirmation that was never received.

const FIELD = { lead: 'lead', investor: 'investor' };

// What the UI shows. Order matters for filters / legend.
const STATUS_LABELS = {
  scheduled: 'Scheduled',
  queued: 'Queued',
  sent: 'Sent',
  delivered: 'Delivered',
  delayed: 'Delayed',
  bounced: 'Bounced',
  complained: 'Marked as spam',
  failed: 'Failed',
  not_sent: 'Not sent'
};

// Confirmed by the provider vs. only recorded by us
const CONFIRMED = new Set(['delivered', 'delayed', 'bounced', 'complained']);

// Plain-language failure text. The raw provider message is never returned to the browser.
function friendlyFailure(status, rawError, broadcastError) {
  if (status === 'bounced') return "The recipient's mail server rejected this email, so it was not delivered.";
  if (status === 'complained') return 'This email was delivered, but the recipient reported it as spam.';
  if (status === 'delayed') return "The recipient's mail server hasn't accepted this email yet. Delivery is still being retried.";
  if (status === 'not_sent') return broadcastError ? 'This broadcast stopped before this email was sent. It can be retried from Broadcasts.' : 'This email was not sent.';
  if (status !== 'failed') return null;
  const e = String(rawError || '').toLowerCase();
  if (/gave up|repeated/.test(e)) return 'The email service was unavailable and sending was retried several times without success.';
  if (/invalid|valid|address|recipient|to\b/.test(e)) return 'The email service rejected the recipient address as invalid.';
  return 'The email could not be sent.';
}

// The status a user should see for one delivery row.
function displayStatus(row, broadcast) {
  if (row.status === 'failed') return 'failed';
  if (row.status === 'pending') return broadcast && broadcast.status === 'failed' ? 'not_sent' : 'queued';
  return row.deliveryStatus || 'sent';
}

const STATUS_QUERY = {
  queued: { status: 'pending' },
  sent: { status: 'sent', deliveryStatus: null },
  failed: { status: 'failed' },
  delivered: { status: 'sent', deliveryStatus: 'delivered' },
  delayed: { status: 'sent', deliveryStatus: 'delayed' },
  bounced: { status: 'sent', deliveryStatus: 'bounced' },
  complained: { status: 'sent', deliveryStatus: 'complained' }
};

function serialize(row, broadcast) {
  const status = displayStatus(row, broadcast);
  const subject = broadcast ? mergeText(broadcast.subject, row.firstName) : '(broadcast deleted)';
  return {
    id: String(row._id),
    type: 'email',
    status,
    statusLabel: STATUS_LABELS[status],
    confirmed: CONFIRMED.has(status),
    subject,
    from: (broadcast && (broadcast.fromEmail || broadcast.senderEmail)) || null,
    to: row.email,
    at: row.attemptedAt || row.createdAt,
    broadcast: broadcast ? { id: String(broadcast._id), subject: broadcast.subject, status: broadcast.status } : null,
    explanation: friendlyFailure(status, row.error, broadcast && broadcast.lastError),
    // A short, user-readable trail (never the provider payload)
    timeline: [
      ...(row.attemptedAt ? [{ label: 'Accepted for sending', at: row.attemptedAt }] : []),
      ...(row.events || [])
        .filter((e) => ['delivered', 'delayed', 'bounced', 'complained'].includes(e.type))
        .map((e) => ({ label: STATUS_LABELS[e.type], at: e.at }))
    ]
  };
}

function serializeScheduled(b, contactIsLead) {
  return {
    id: `scheduled-${b._id}`,
    type: 'email',
    status: 'scheduled',
    statusLabel: STATUS_LABELS.scheduled,
    confirmed: false,
    subject: b.subject,
    from: b.senderEmail || null,
    to: null,
    at: b.scheduledAt,
    broadcast: { id: String(b._id), subject: b.subject, status: b.status },
    explanation: 'This broadcast is scheduled and has not been sent yet.',
    timeline: [],
    contactIsLead
  };
}

// Paged, filtered history for one contact. `kind` is 'lead' | 'investor'.
async function listForContact({ kind, id, status, from, to, broadcast, page = 1, limit = 20 }) {
  const field = FIELD[kind];
  const oid = new mongoose.Types.ObjectId(id);
  const lim = Math.min(Math.max(parseInt(limit) || 20, 1), 50);
  const pg = Math.max(parseInt(page) || 1, 1);

  const filter = { [field]: oid };
  if (status && STATUS_QUERY[status]) Object.assign(filter, STATUS_QUERY[status]);
  if (broadcast && mongoose.isValidObjectId(broadcast)) filter.broadcast = new mongoose.Types.ObjectId(broadcast);
  const range = {};
  if (from && !isNaN(new Date(from))) range.$gte = new Date(from);
  if (to && !isNaN(new Date(to))) { const d = new Date(to); d.setHours(23, 59, 59, 999); range.$lte = d; }
  if (Object.keys(range).length) filter.createdAt = range;

  const [rows, total, broadcastIds] = await Promise.all([
    BroadcastDelivery.find(filter).sort({ createdAt: -1, _id: -1 }).skip((pg - 1) * lim).limit(lim).lean(),
    BroadcastDelivery.countDocuments(filter),
    pg === 1 ? BroadcastDelivery.distinct('broadcast', { [field]: oid }) : [],
  ]);

  const needed = [...new Set([...rows.map((r) => String(r.broadcast)), ...broadcastIds.slice(0, 200).map(String)])];
  const broadcasts = needed.length
    ? await Broadcast.find({ _id: { $in: needed } }).select('subject fromEmail senderEmail status lastError sentAt').lean()
    : [];
  const byId = new Map(broadcasts.map((b) => [String(b._id), b]));

  let items = rows.map((r) => serialize(r, byId.get(String(r.broadcast))));

  // Broadcasts that include this contact but haven't been sent yet. Shown first, only on an unfiltered first page.
  let scheduled = [];
  const unfiltered = pg === 1 && !broadcast && !from && !to && (!status || status === 'scheduled');
  if (unfiltered) {
    scheduled = await Broadcast.find({ status: 'scheduled', [`audience.${kind}Ids`]: oid })
      .select('subject senderEmail scheduledAt status').sort({ scheduledAt: 1 }).limit(20).lean();
    items = [...scheduled.map((b) => serializeScheduled(b, kind === 'lead')), ...(status === 'scheduled' ? [] : items)];
  }

  return {
    items,
    total: status === 'scheduled' ? scheduled.length : total,
    page: pg,
    limit: lim,
    hasMore: status === 'scheduled' ? false : pg * lim < total,
    // For the "broadcast" filter: every broadcast that has emailed this contact
    broadcasts: pg === 1
      ? broadcastIds.map(String).map((bid) => byId.get(bid)).filter(Boolean)
          .sort((a, b) => new Date(b.sentAt || 0) - new Date(a.sentAt || 0))
          .map((b) => ({ id: String(b._id), subject: b.subject }))
      : undefined
  };
}

module.exports = { listForContact, displayStatus, serialize, friendlyFailure, STATUS_LABELS };

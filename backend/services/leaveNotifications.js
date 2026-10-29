// Leave emails. The status change is committed first; this module then records who should be emailed (one
// LeaveNotification row per leave, event and recipient, unique) and sends them. A row is claimed before sending and
// marked sent only after the email service reports success, so a retry never repeats a sent email and a failure never
// touches the leave. Failed rows are retried by the leave tick (GET /api/cron/leaves). Modelled on services/leadDigests.js.
const Leave = require('../models/Leave');
const LeaveNotification = require('../models/LeaveNotification');
const User = require('../models/User');
const { sendEmail } = require('../utils/emailService');
const { renderLeaveEmail } = require('../utils/leaveEmails');
const { getPolicy, sameId } = require('./leaves');

const STALE_CLAIM_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const BATCH = 100;

// Mutable on purpose so tests can swap the sender.
const deps = { send: sendEmail };

const lower = (e) => String(e || '').trim().toLowerCase();

// Active, real accounts that may decide leave: leaves.manage holders and superadmins (not the access level or job role).
const reviewerUsers = () => User.find({
  isActive: true, isServiceAccount: { $ne: true },
  $or: [{ role: 'superadmin' }, { permissions: 'leaves.manage' }]
}).select('email').lean();

// Who gets which email for an event. De-duplicated by lowercased email; the person who acted is not emailed as a
// reviewer or CEO about their own action. Order matters for de-duplication: applicant, then CEO, then reviewers.
async function planRecipients({ event, leave, actorId }) {
  const applicantId = leave.user._id || leave.user;
  const applicant = leave.user.email ? leave.user : await User.findById(applicantId).select('email').lean();
  const wantReviewers = ['submitted', 'cancelled'].includes(event);
  const wantCeo = leave.leaveType === 'longer';
  const out = [];
  const seen = new Set();
  const add = (audience, email, userId) => {
    const e = lower(email);
    if (!e || seen.has(e)) return;
    seen.add(e);
    out.push({ audience, recipientEmail: e, ...(userId ? { recipientUser: userId } : {}) });
  };

  if (applicant) add('applicant', applicant.email, applicant._id);
  const actor = actorId ? await User.findById(actorId).select('email').lean() : null;
  const actorEmail = actor ? lower(actor.email) : null;
  if (wantCeo) {
    const policy = await getPolicy();
    if (lower(policy.ceoRecipient) !== actorEmail) add('ceo', policy.ceoRecipient);
  }
  if (wantReviewers) {
    for (const r of await reviewerUsers()) {
      if (sameId(r._id, applicantId) || (actorId && sameId(r._id, actorId))) continue;
      add('reviewer', r.email, r._id);
    }
  }
  return out;
}

// Creates the rows for an event (idempotent: an existing row is left as it is). Returns every row of the event.
async function enqueue({ event, leave, actorId }) {
  const populated = leave.user && leave.user.firstName ? leave : await Leave.findById(leave._id).populate('user', 'firstName lastName email');
  const plan = await planRecipients({ event, leave: populated, actorId });
  for (const p of plan) {
    try {
      await LeaveNotification.create({ leave: leave._id, event, ...p });
    } catch (err) {
      if (err.code !== 11000) throw err; // already queued: this action was repeated
    }
  }
  return LeaveNotification.find({ leave: leave._id, event }).lean();
}

// Returns the row when this caller may send it, or null when it is sent, in progress elsewhere, or out of attempts.
function claim(row, now) {
  return LeaveNotification.findOneAndUpdate(
    {
      _id: row._id, attempts: { $lt: MAX_ATTEMPTS },
      $or: [{ status: { $in: ['pending', 'failed'] } }, { status: 'sending', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }]
    },
    { $set: { status: 'sending', claimedAt: now }, $inc: { attempts: 1 }, $unset: { error: 1 } },
    { new: true }
  );
}

async function sendRow(row, now = new Date()) {
  const claimed = await claim(row, now);
  if (!claimed) return 'skipped';
  try {
    const leave = await Leave.findById(claimed.leave).populate('user', 'firstName lastName email').populate('reviewedBy', 'firstName lastName').populate('cancelledBy', 'firstName lastName');
    if (!leave) throw new Error('leave not found');
    const mail = renderLeaveEmail({ event: claimed.event, audience: claimed.audience, leave });
    const result = await deps.send({ to: claimed.recipientEmail, subject: mail.subject, html: mail.html, text: mail.text });
    if (result && result.success === false) throw new Error(result.error || 'send failed');
    await LeaveNotification.updateOne({ _id: claimed._id }, { $set: { status: 'sent', sentAt: new Date() }, $unset: { error: 1 } });
    return 'sent';
  } catch (err) {
    await LeaveNotification.updateOne({ _id: claimed._id }, { $set: { status: 'failed', error: String(err.message || 'send failed').slice(0, 300) } });
    console.error('[leave-notifications] Send failed:', claimed.event, claimed.audience, String(claimed._id)); // no personal data
    return 'failed';
  }
}

// Queue and send for a committed event. Never throws: whatever goes wrong is left for the retry tick.
async function notify({ event, leave, actorId }) {
  try {
    const rows = await enqueue({ event, leave, actorId });
    for (const row of rows) await sendRow(row);
  } catch (err) {
    console.error('[leave-notifications] Could not queue', event, String(leave && leave._id), err.message);
  }
}

// Fire and forget for request handlers: the response never waits for email.
const notifyInBackground = (args) => { notify(args).catch(() => {}); };

// Sends every row that is waiting: pending, failed (with attempts left) and stuck in "sending".
async function processDue(now = new Date()) {
  const rows = await LeaveNotification.find({
    attempts: { $lt: MAX_ATTEMPTS },
    $or: [{ status: { $in: ['pending', 'failed'] } }, { status: 'sending', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }]
  }).sort({ createdAt: 1 }).limit(BATCH).lean();
  const counts = { sent: 0, failed: 0, skipped: 0 };
  for (const row of rows) counts[await sendRow(row, now)] += 1;
  return counts;
}

// Rows an administrator may want to look at: failed, or waiting for more than a few minutes (not ones being sent right now).
const listProblems = async (limit = 50, now = new Date()) => LeaveNotification.find({
  $or: [{ status: 'failed' }, { status: { $in: ['pending', 'sending'] }, updatedAt: { $lt: new Date(now.getTime() - 5 * 60 * 1000) } }]
}).sort({ updatedAt: -1 }).limit(limit).select('leave event audience status attempts error updatedAt').lean();

module.exports = { deps, STALE_CLAIM_MS, MAX_ATTEMPTS, planRecipients, enqueue, sendRow, notify, notifyInBackground, processDue, listProblems };

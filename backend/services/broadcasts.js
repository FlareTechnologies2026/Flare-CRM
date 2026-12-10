const mongoose = require('mongoose');
const Broadcast = require('../models/Broadcast');
const BroadcastDelivery = require('../models/BroadcastDelivery');
const BroadcastAttachment = require('../models/BroadcastAttachment');
const Lead = require('../models/Lead');
const AuditLog = require('../models/AuditLog');
const { isValidEmail, renderBroadcastHtml, renderBroadcastText, mergeText } = require('../utils/broadcastEmail');
const { sesBatchSender, isConfigured } = require('../utils/sesSender');
const { decodeUpload } = require('../utils/broadcastAttachments');
const { BROADCAST_SENDERS, isAllowedSender } = require('../utils/broadcastSenders');
const recipients = require('./broadcastRecipients');
const { eligibleLeadFilter } = recipients;

// ---------------------------------------------------------------------------------------------
// Tunables. SES sends one email per request; the sender paces itself to SES_SEND_RATE per second.
// Chunks are small so that at most 25 emails can be "accepted by SES but not yet recorded" if a worker dies.
// ---------------------------------------------------------------------------------------------
const CHUNK_SIZE = 25;
const LEASE_MS = 90_000; // a worker owns a broadcast this long; re-extended before every chunk
const PAUSE_BETWEEN_CHUNKS_MS = 250;
const MAX_TRANSIENT_FAILURES = 5;
const DEFAULT_BUDGET_MS = 40_000; // per tick/request; the rest resumes on the next tick

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpError(statusCode, message, errors) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.isOperational = true;
  if (errors) err.errors = errors;
  return err;
}

const hasPermission = (actor, perm) =>
  actor.role === 'superadmin' || (actor.permissions || []).includes(perm);

const audit = (actor, action, id, description) =>
  AuditLog.log({ user: actor._id, action, entity: 'broadcast', entityId: id, description });

function publicBaseUrl() {
  const raw = process.env.APP_URL || (process.env.FRONTEND_URL || '').split(',')[0] || '';
  return raw.trim().replace(/\/$/, '');
}

function getSenderConfig() {
  const email = (process.env.BROADCAST_FROM_EMAIL || process.env.FROM_EMAIL || '').trim();
  const name = (process.env.BROADCAST_FROM_NAME ?? process.env.FROM_NAME ?? '').trim();
  const base = publicBaseUrl();
  // The CRM is served under /admin in production (see server.js); the logo lives in the frontend's public folder.
  const logoUrl = base && /^https:\/\//.test(base) ? `${base}/admin/logo.png.png` : undefined;
  return { email, from: name ? `${name} <${email}>` : email, logoUrl };
}

// The "From" header for an allowlisted sender address (display name comes from config).
function fromFor(email) {
  const name = (process.env.BROADCAST_FROM_NAME ?? process.env.FROM_NAME ?? '').trim();
  return name ? `${name} <${email}>` : email;
}

// Cheap estimate for the "Broadcast now" confirmation (the exact audience is frozen at send time).
const audienceEstimate = () => Lead.countDocuments({ isActive: true, ...eligibleLeadFilter() });

// ---------------------------------------------------------------------------------------------
// Audience. The ONE place that decides who receives a broadcast — segmentation can change this
// function later without touching sending, scheduling or the UI.
//
// Rule: every *active* lead (isActive: true; archived leads are excluded) except Won leads and leads with a
// placeholder email (Lost leads stay eligible), using
// Lead.email. Invalid addresses are skipped; duplicates (case-insensitive) collapse to one recipient.
// ---------------------------------------------------------------------------------------------
async function resolveAudience() {
  const leads = await Lead.find({ isActive: true, ...eligibleLeadFilter() }).select('email firstName').sort({ _id: 1 }).lean();
  const seen = new Set();
  const recipients = [];
  let skippedInvalid = 0;
  let duplicates = 0;
  for (const l of leads) {
    const email = String(l.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) { skippedInvalid++; continue; }
    if (seen.has(email)) { duplicates++; continue; }
    seen.add(email);
    recipients.push({ lead: l._id, email, firstName: l.firstName });
  }
  return { recipients, skippedInvalid, duplicates };
}

// ---------------------------------------------------------------------------------------------
// Serialisation
// ---------------------------------------------------------------------------------------------
function serializeBroadcast(o, withContent = false) {
  const cfg = getSenderConfig();
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  return {
    id: String(o._id),
    subject: o.subject,
    preview: o.preview,
    ...(withContent
      ? {
          content: o.content,
          // Exactly what a recipient sees (brand shell, preheader), with the literal {{first_name}} token left visible.
          previewHtml: renderBroadcastHtml({ content: o.content, preview: o.preview, keepTokens: true, logoUrl: cfg.logoUrl })
        }
      : {}),
    attachments: (o.attachments || []).map((a) => ({ id: String(a._id), filename: a.filename, contentType: a.contentType, size: a.size })),
    status: o.status,
    scheduledAt: iso(o.scheduledAt),
    startedAt: iso(o.startedAt),
    sentAt: iso(o.sentAt),
    createdAt: iso(o.createdAt),
    updatedAt: iso(o.updatedAt),
    fromEmail: o.fromEmail || null,
    senderEmail: o.senderEmail || null,
    audienceMode: o.audienceMode || 'all_leads',
    audience: {
      manualEmails: (o.audience && o.audience.manualEmails) || [],
      leadCount: ((o.audience && o.audience.leadIds) || []).length,
      investorCount: ((o.audience && o.audience.investorIds) || []).length,
      importedCount: ((o.audience && o.audience.importedContacts) || []).length,
      ...(withContent ? {
        leadIds: ((o.audience && o.audience.leadIds) || []).map(String),
        investorIds: ((o.audience && o.audience.investorIds) || []).map(String),
        importedContacts: ((o.audience && o.audience.importedContacts) || []).map((c) => ({ email: c.email, name: c.name || '' }))
      } : {})
    },
    audienceSummary: { manual: 0, leads: 0, investors: 0, imported: 0, unique: 0, ...(o.audienceSummary || {}) },
    recipientCount: o.recipientCount || 0,
    sentCount: o.sentCount || 0,
    failedCount: o.failedCount || 0,
    lastError: o.lastError || null
  };
}

// ---------------------------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------------------------
async function list() {
  // Content is excluded: the list only needs metadata, and bodies are fetched when one is opened.
  const items = await Broadcast.find().select('-content').sort({ createdAt: -1 }).lean();
  return items.map((b) => serializeBroadcast(b));
}

async function get(id) {
  const b = await Broadcast.findById(id).lean();
  if (!b) throw httpError(404, 'Broadcast not found');
  return serializeBroadcast(b, true);
}

function assertFuture(date, now) {
  if (date.getTime() <= now.getTime()) {
    const message = 'Choose a date and time in the future';
    throw httpError(400, message, [{ field: 'scheduledAt', message }]);
  }
}

// Scheduling authorises a future send to every lead, so it needs the send permission, not just create/edit.
function assertMaySchedule(actor) {
  if (!hasPermission(actor, 'broadcasts.send')) {
    throw httpError(403, "You don't have permission to schedule or send broadcasts");
  }
}

// Validates the sender/recipient part of a request (merged with what is already stored when editing) and
// returns the fields to store. `resolution` is the live preview of who would receive it.
async function buildAudience(input, current) {
  const stored = (current && current.audienceMode === 'selected' && current.audience) || {};
  const senderEmail = input.senderEmail !== undefined ? input.senderEmail : (current && current.senderEmail) || null;
  if (senderEmail && !isAllowedSender(senderEmail)) {
    const message = 'Choose one of the approved sender addresses';
    throw httpError(400, message, [{ field: 'senderEmail', message }]);
  }
  const manualEmails = input.manualEmails !== undefined ? recipients.cleanManualEmails(input.manualEmails) : stored.manualEmails || [];
  const leadIds = input.leadIds !== undefined ? recipients.uniqueIds(input.leadIds) : (stored.leadIds || []).map(String);
  const investorIds = input.investorIds !== undefined ? recipients.uniqueIds(input.investorIds) : (stored.investorIds || []).map(String);
  const importedContacts = input.importedContacts !== undefined
    ? recipients.cleanImportedContacts(input.importedContacts)
    : (stored.importedContacts || []).map((c) => ({ email: c.email, name: c.name || '' }));
  const resolution = await recipients.resolveSelection({ manualEmails, leadIds, investorIds, importedContacts });
  const { manual, leads, investors, imported, unique } = resolution.summary;
  const normalizedSender = senderEmail ? senderEmail.trim().toLowerCase() : null;
  return {
    senderEmail: normalizedSender,
    resolution,
    fields: {
      senderEmail: normalizedSender,
      audienceMode: 'selected',
      audience: { manualEmails, leadIds, investorIds, importedContacts },
      audienceSummary: { manual, leads, investors, imported, unique }
    }
  };
}

// A broadcast may only be scheduled or sent with an approved sender and at least one real recipient.
function assertReadyToSend(senderEmail, resolution) {
  const errors = [];
  if (!isAllowedSender(senderEmail)) errors.push({ field: 'senderEmail', message: 'Choose a sender address' });
  if (resolution.summary.unique === 0) errors.push({ field: 'recipients', message: 'Add at least one recipient' });
  if (errors.length) throw httpError(400, errors[0].message, errors);
}

const wantsAudience = (input) =>
  input.senderEmail !== undefined || input.manualEmails !== undefined || input.leadIds !== undefined || input.investorIds !== undefined || input.importedContacts !== undefined;

async function create(actor, input, now = new Date()) {
  if (input.scheduledAt) {
    assertMaySchedule(actor);
    assertFuture(input.scheduledAt, now);
  }
  // New broadcasts always use explicit recipients (never the legacy "every lead").
  const built = await buildAudience(input, null);
  if (input.scheduledAt) assertReadyToSend(built.senderEmail, built.resolution);
  const _id = new mongoose.Types.ObjectId();
  const { metas } = await saveNewAttachments(_id, input.attachments || [], []);
  let b;
  try {
    b = await Broadcast.create({
      _id,
      subject: input.subject,
      preview: input.preview,
      content: input.content,
      attachments: metas,
      status: input.scheduledAt ? 'scheduled' : 'draft',
      scheduledAt: input.scheduledAt || null,
      createdBy: actor._id,
      fromEmail: built.senderEmail || getSenderConfig().email,
      ...built.fields
    });
  } catch (err) {
    await BroadcastAttachment.deleteMany({ broadcast: _id });
    throw err;
  }
  await audit(actor, 'create', b._id, `Created broadcast "${b.subject}" (${b.status})`);
  return serializeBroadcast(b.toObject(), true);
}

// Only draft/scheduled broadcasts are editable. The status condition is part of the write itself, so an
// edit can never slip in after a send has been claimed.
async function update(actor, id, input, now = new Date()) {
  const current = await Broadcast.findById(id).select('status attachments senderEmail audienceMode audience').lean();
  if (!current) throw httpError(404, 'Broadcast not found');
  if (current.status === 'scheduled' || input.scheduledAt) assertMaySchedule(actor);

  const $set = {};
  if (input.subject !== undefined) $set.subject = input.subject;
  if (input.preview !== undefined) $set.preview = input.preview;
  if (input.content !== undefined) $set.content = input.content;
  if (input.scheduledAt !== undefined) {
    if (input.scheduledAt) {
      assertFuture(input.scheduledAt, now);
      $set.scheduledAt = input.scheduledAt;
      $set.status = 'scheduled';
    } else {
      $set.scheduledAt = null;
      $set.status = 'draft';
    }
  }

  // Sender / recipients. Editing any of them converts a legacy "all leads" broadcast to explicit recipients.
  const willBeScheduled = input.scheduledAt !== undefined ? !!input.scheduledAt : current.status === 'scheduled';
  if (wantsAudience(input) || (willBeScheduled && current.audienceMode === 'selected')) {
    const built = await buildAudience(input, current);
    if (willBeScheduled) assertReadyToSend(built.senderEmail, built.resolution);
    if (wantsAudience(input)) Object.assign($set, built.fields);
  }

  // New files are stored first and removed again if the edit is refused (e.g. it started sending meanwhile).
  let addedIds = [];
  if (input.attachments !== undefined) {
    const saved = await saveNewAttachments(new mongoose.Types.ObjectId(id), input.attachments, current.attachments || []);
    $set.attachments = saved.metas;
    addedIds = saved.addedIds;
  }

  const updated = await Broadcast.findOneAndUpdate(
    { _id: id, status: { $in: ['draft', 'scheduled'] } },
    { $set },
    { new: true }
  ).lean();
  if (!updated) {
    if (addedIds.length) await BroadcastAttachment.deleteMany({ _id: { $in: addedIds } });
    await throwNotEditable(id, 'edited');
  }
  if (input.attachments !== undefined) {
    await BroadcastAttachment.deleteMany({ broadcast: id, _id: { $nin: updated.attachments.map((a) => a._id) } });
  }
  await audit(actor, 'update', updated._id, `Updated broadcast "${updated.subject}"`);
  return serializeBroadcast(updated, true);
}

// Drafts, scheduled broadcasts and failed ones that never delivered anything may be deleted. Anything that
// has been (even partly) sent is kept as a historical record.
async function remove(actor, id) {
  const res = await Broadcast.findOneAndDelete({ _id: id, status: { $in: ['draft', 'scheduled', 'failed'] }, sentCount: 0 }).lean();
  if (!res) {
    const existing = await Broadcast.findById(id).select('status').lean();
    if (!existing) throw httpError(404, 'Broadcast not found');
    throw httpError(409, "This broadcast has been sent (or is sending), so it's kept as a record and can't be deleted.");
  }
  await BroadcastDelivery.deleteMany({ broadcast: id });
  await BroadcastAttachment.deleteMany({ broadcast: id });
  await audit(actor, 'delete', res._id, `Deleted broadcast "${res.subject}"`);
}

// Turns the attachment list from a request (ids to keep + new uploads) into the metadata stored on the
// broadcast, and stores the bytes of the new uploads. Throws before storing anything if a file is invalid.
async function saveNewAttachments(broadcastId, items, existing) {
  const keep = new Map(existing.map((a) => [String(a._id), a]));
  const seen = new Set();
  const metas = [];
  const docs = [];

  for (const item of items) {
    if (item.id) {
      const kept = keep.get(item.id);
      if (!kept) {
        const message = 'An attached file no longer exists. Please attach it again.';
        throw httpError(400, message, [{ field: 'attachments', message }]);
      }
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      metas.push({ _id: kept._id, filename: kept.filename, contentType: kept.contentType, size: kept.size });
    } else {
      const f = decodeUpload(item);
      const _id = new mongoose.Types.ObjectId();
      metas.push({ _id, filename: f.filename, contentType: f.contentType, size: f.size });
      docs.push({ _id, broadcast: broadcastId, filename: f.filename, contentType: f.contentType, size: f.size, data: f.data });
    }
  }
  if (docs.length) await BroadcastAttachment.insertMany(docs);
  return { metas, addedIds: docs.map((d) => d._id) };
}

async function getAttachment(broadcastId, attachmentId) {
  const doc = await BroadcastAttachment.findOne({ _id: attachmentId, broadcast: broadcastId });
  if (!doc) throw httpError(404, 'Attachment not found');
  return { filename: doc.filename, contentType: doc.contentType, data: doc.data };
}

async function throwNotEditable(id, verb) {
  const existing = await Broadcast.findById(id).select('status').lean();
  if (!existing) throw httpError(404, 'Broadcast not found');
  throw httpError(409, `This broadcast is ${existing.status} and can't be ${verb}.`);
}

// ---------------------------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------------------------

// Broadcast now: bypass the schedule. Claims atomically, then sends as much as the time budget allows;
// the scheduler finishes the rest.
async function sendNow(actor, id, opts = {}) {
  const now = (opts.now || (() => new Date()))();
  const before = await Broadcast.findById(id).select('status senderEmail audienceMode audience').lean();
  if (!before) throw httpError(404, 'Broadcast not found');
  if (before.audienceMode === 'selected' && (before.status === 'draft' || before.status === 'scheduled')) {
    const live = await recipients.resolveSelection({
      manualEmails: before.audience.manualEmails,
      leadIds: before.audience.leadIds,
      investorIds: before.audience.investorIds,
      importedContacts: before.audience.importedContacts || []
    });
    assertReadyToSend(before.senderEmail, live);
  }
  const claimed = await Broadcast.findOneAndUpdate(
    { _id: id, status: { $in: ['draft', 'scheduled'] } },
    { $set: { status: 'sending', startedAt: now, lockedUntil: new Date(now.getTime() + LEASE_MS), lastError: null, transientFailures: 0, fromEmail: getSenderConfig().email } },
    { new: true }
  ).lean();
  if (!claimed) await throwNotEditable(id, 'sent now');
  await audit(actor, 'status_change', claimed._id, `Broadcast now: "${claimed.subject}"`);
  await runClaimed(id, opts);
  return get(id);
}

// Retry a failed broadcast, or re-send only the rejected recipients of one that finished with failures.
// Already-delivered recipients are never re-sent.
async function retry(actor, id, opts = {}) {
  const now = (opts.now || (() => new Date()))();
  const claimed = await Broadcast.findOneAndUpdate(
    { _id: id, $or: [{ status: 'failed' }, { status: 'sent', failedCount: { $gt: 0 } }] },
    { $set: { status: 'sending', lockedUntil: new Date(now.getTime() + LEASE_MS), lastError: null, transientFailures: 0, startedAt: now } },
    { new: true }
  ).lean();
  if (!claimed) await throwNotEditable(id, 'retried');
  await BroadcastDelivery.updateMany({ broadcast: id, status: 'failed' }, { $set: { status: 'pending', error: null } });
  if (claimed.recipientCount === 0) await Broadcast.updateOne({ _id: id }, { $set: { audienceSnapshotAt: null } });
  await audit(actor, 'status_change', claimed._id, `Retry: "${claimed.subject}"`);
  await runClaimed(id, opts);
  return get(id);
}

// Scheduler entry point. Stateless: everything it needs is in the database, so a restart, redeploy or
// missed tick only delays a send — it never loses or repeats one.
//  1. Claims scheduled broadcasts whose time has come.
//  2. Resumes broadcasts left in "sending" whose worker died or ran out of time (lease expired).
async function processDue(opts = {}) {
  const nowFn = opts.now || (() => new Date());
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const handled = [];

  while (Date.now() < deadline) {
    const now = nowFn();
    let claimed = await Broadcast.findOneAndUpdate(
      { status: 'scheduled', scheduledAt: { $lte: now } },
      { $set: { status: 'sending', startedAt: now, lockedUntil: new Date(now.getTime() + LEASE_MS), lastError: null, transientFailures: 0, fromEmail: getSenderConfig().email } },
      { sort: { scheduledAt: 1 }, new: true }
    ).lean();

    if (!claimed) {
      claimed = await Broadcast.findOneAndUpdate(
        { status: 'sending', _id: { $nin: handled }, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] },
        { $set: { lockedUntil: new Date(now.getTime() + LEASE_MS) } },
        { sort: { updatedAt: 1 }, new: true }
      ).lean();
    }
    if (!claimed) break;

    const id = String(claimed._id);
    handled.push(id);
    await runClaimed(id, { ...opts, budgetMs: Math.max(1000, deadline - Date.now()) });
  }
  return { handled };
}

// Sends pending recipients of a broadcast this worker has already claimed (status 'sending' + lease).
async function runClaimed(id, opts) {
  const sender = opts.sender || sesBatchSender;
  const nowFn = opts.now || (() => new Date());
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const cfg = getSenderConfig();

  const b = await Broadcast.findById(id).lean();
  if (!b || b.status !== 'sending') return 'lost-lease';

  // The sender is re-validated against the allowlist here, at the last moment, whatever was stored.
  // Broadcasts that predate sender selection (no senderEmail, legacy audience) use the configured default.
  const usesChosenSender = b.audienceMode === 'selected' || Boolean(b.senderEmail);
  if (usesChosenSender && !isAllowedSender(b.senderEmail)) {
    await Broadcast.updateOne(
      { _id: id, status: 'sending' },
      { $set: { status: 'failed', lockedUntil: null, lastError: 'This broadcast has no approved sender address, so nothing was sent. Edit it and choose a sender.' } }
    );
    return 'failed';
  }
  const senderEmail = usesChosenSender ? b.senderEmail.trim().toLowerCase() : cfg.email;
  const fromHeader = usesChosenSender ? fromFor(senderEmail) : cfg.from;
  if (b.fromEmail !== senderEmail) await Broadcast.updateOne({ _id: id }, { $set: { fromEmail: senderEmail } });

  const attachmentIds = (b.attachments || []).map((a) => a._id);
  const pauseMs = opts.pauseMs ?? PAUSE_BETWEEN_CHUNKS_MS;
  const chunkSize = opts.chunkSize ?? CHUNK_SIZE;

  let attachments;
  if (attachmentIds.length > 0) {
    const docs = await BroadcastAttachment.find({ _id: { $in: attachmentIds } });
    if (docs.length !== attachmentIds.length) {
      // Never send recipients an email that is missing its files.
      await Broadcast.updateOne(
        { _id: id, status: 'sending' },
        { $set: { status: 'failed', lockedUntil: null, lastError: 'One of the attached files is missing, so nothing was sent. Edit the broadcast and attach the files again.' } }
      );
      return 'failed';
    }
    attachments = attachmentIds.map((aid) => {
      const d = docs.find((x) => String(x._id) === String(aid));
      return { filename: d.filename, contentType: d.contentType, content: d.data };
    });
  }

  if (!senderEmail) {
    await Broadcast.updateOne(
      { _id: id, status: 'sending' },
      { $set: { status: 'failed', lockedUntil: null, lastError: 'No sender address is configured (set BROADCAST_FROM_EMAIL or FROM_EMAIL), so nothing was sent.' } }
    );
    return 'failed';
  }

  if (!b.audienceSnapshotAt) await snapshotAudience(b, nowFn());

  const release = (extra = {}) =>
    Broadcast.updateOne({ _id: id, status: 'sending' }, { $set: { lockedUntil: null, ...extra } });

  for (;;) {
    if (Date.now() >= deadline) {
      await release();
      return 'paused'; // lease released: the next scheduler tick resumes immediately
    }

    const pending = await BroadcastDelivery.find({ broadcast: id, status: 'pending' }).sort({ _id: 1 }).limit(chunkSize).lean();
    if (pending.length === 0) break;

    // Extend the lease; if the status changed under us (should not happen) stop touching it.
    const held = await Broadcast.updateOne({ _id: id, status: 'sending' }, { $set: { lockedUntil: new Date(nowFn().getTime() + LEASE_MS) } });
    if (held.matchedCount === 0) return 'lost-lease';

    const emails = pending.map((d) => ({
      from: fromHeader,
      to: [d.email],
      subject: mergeText(b.subject, d.firstName),
      html: renderBroadcastHtml({ content: b.content, preview: b.preview, firstName: d.firstName, logoUrl: cfg.logoUrl }),
      text: renderBroadcastText({ content: b.content, firstName: d.firstName }),
      ...(attachments ? { attachments } : {})
    }));
    // Kept for the sender contract and for tests; SES has no idempotency and ignores it. A recipient is never
    // emailed twice because every email SES accepted is recorded (below) before anything is retried, and the
    // next round only picks up rows that are still pending.
    const key = `bc-${id}-${pending[0]._id}-${pending.length}`;
    const res = await sender(emails, key);

    if (res.kind === 'ok') {
      await recordResults(id, pending, pending.map((_, i) => i), res.ids, res.rejected, nowFn());
      await Broadcast.updateOne({ _id: id }, { $set: { transientFailures: 0 } });
      await sleep(pauseMs);
      continue;
    }

    // The sender stopped part-way: record what SES already accepted or rejected first, so the retry
    // below (which re-reads pending rows) never sends those again.
    if (res.done && res.done.handled && res.done.handled.length) {
      await recordResults(id, pending, res.done.handled, res.done.ids, res.done.rejected, nowFn());
    }

    if (res.kind === 'rate') {
      await sleep(Math.min(2000, pauseMs * 8 + 500)); // back off, then retry whatever is still pending
      continue;
    }

    if (res.kind === 'quota') {
      await release({ lastError: `${res.message} Sending will resume automatically once your plan's limit resets.`.slice(0, 500) });
      return 'paused';
    }

    if (res.kind === 'transient') {
      const fresh = await Broadcast.findByIdAndUpdate(id, { $inc: { transientFailures: 1 }, $set: { lastError: res.message } }, { new: true }).lean();
      if ((fresh && fresh.transientFailures) >= MAX_TRANSIENT_FAILURES) {
        await BroadcastDelivery.updateMany({ broadcast: id, status: 'pending' }, { $set: { status: 'failed', error: 'Gave up after repeated email provider errors' } });
        break; // finalise below
      }
      await release();
      return 'paused';
    }

    // fatal: configuration problem. Leave every unsent recipient pending so Retry resumes after it is fixed.
    await Broadcast.updateOne({ _id: id, status: 'sending' }, { $set: { status: 'failed', lockedUntil: null, lastError: String(res.message).slice(0, 500) } });
    await syncCounts(id);
    return 'failed';
  }

  await finalize(id, nowFn());
  return 'finished';
}

// Freezes who receives the broadcast. Selected records and manual addresses are resolved NOW (so a record that
// was archived or whose email changed after scheduling is handled correctly), de-duplicated by address, and
// written as one delivery row per address. The unique {broadcast, email} index is the final guard: even if this
// ran twice, an address can only ever have one delivery row, so it can only ever be emailed once.
async function snapshotAudience(b, at) {
  const id = String(b._id);
  const list = b.audienceMode === 'selected'
    ? (await recipients.resolveSelection({
        manualEmails: (b.audience && b.audience.manualEmails) || [],
        leadIds: (b.audience && b.audience.leadIds) || [],
        investorIds: (b.audience && b.audience.investorIds) || [],
        importedContacts: (b.audience && b.audience.importedContacts) || []
      })).recipients
    : (await resolveAudience()).recipients.map((r) => ({ ...r, source: 'lead' }));
  if (list.length > 0) {
    try {
      await BroadcastDelivery.insertMany(
        list.map((r) => ({ broadcast: id, lead: r.lead, investor: r.investor, source: r.source, email: r.email, firstName: r.firstName, status: 'pending' })),
        { ordered: false }
      );
    } catch (err) {
      // E11000 = already snapshotted by an earlier (interrupted) attempt; the unique index kept it consistent.
      const onlyDuplicates = err.code === 11000 || (err.writeErrors || []).every((w) => (w.err ? w.err.code : w.code) === 11000);
      if (!onlyDuplicates) throw err;
    }
  }
  const total = await BroadcastDelivery.countDocuments({ broadcast: id });
  await Broadcast.updateOne({ _id: id }, { $set: { audienceSnapshotAt: at, recipientCount: total } });
}

// Writes the outcome of the emails at `indexes` of a chunk: accepted ones become 'sent' with the provider's
// message id, rejected ones 'failed' with the reason. Rows not listed stay pending (they were not sent).
async function recordResults(id, pending, indexes, ids, rejected, at) {
  const rejectedAt = new Map((rejected || []).map((r) => [r.index, r.message]));
  const ops = indexes.map((i) => ({
    updateOne: {
      filter: { _id: pending[i]._id },
      update: rejectedAt.has(i)
        ? { $set: { status: 'failed', error: rejectedAt.get(i), attemptedAt: at } }
        : { $set: { status: 'sent', providerId: ids[i], error: null, attemptedAt: at } }
    }
  }));
  if (ops.length === 0) return;
  await BroadcastDelivery.bulkWrite(ops);
  const failed = indexes.filter((i) => rejectedAt.has(i)).length;
  await Broadcast.updateOne({ _id: id }, { $inc: { sentCount: indexes.length - failed, failedCount: failed } });
}

async function syncCounts(id) {
  const [sent, failed] = await Promise.all([
    BroadcastDelivery.countDocuments({ broadcast: id, status: 'sent' }),
    BroadcastDelivery.countDocuments({ broadcast: id, status: 'failed' })
  ]);
  await Broadcast.updateOne({ _id: id }, { $set: { sentCount: sent, failedCount: failed } });
  return { sent, failed };
}

async function finalize(id, at) {
  const { sent, failed } = await syncCounts(id);
  const b = await Broadcast.findById(id).select('sentAt recipientCount').lean();
  const noRecipients = ((b && b.recipientCount) || 0) === 0;
  const status = sent > 0 ? 'sent' : 'failed';
  const lastError =
    sent > 0
      ? failed > 0
        ? `${failed} recipient${failed === 1 ? ' was' : 's were'} rejected by the email provider.`
        : null
      : noRecipients
        ? 'There are no leads with a valid email address to send to.'
        : 'Every recipient was rejected by the email provider.';
  await Broadcast.updateOne(
    { _id: id, status: 'sending' },
    { $set: { status, sentAt: (b && b.sentAt) || at, lockedUntil: null, lastError } }
  );
}

module.exports = {
  CHUNK_SIZE,
  getSenderConfig,
  emailConfigured: () => isConfigured() && Boolean(getSenderConfig().email),
  audienceEstimate,
  BROADCAST_SENDERS,
  buildAudience,
  resolveAudience,
  serializeBroadcast,
  list,
  get,
  create,
  update,
  remove,
  getAttachment,
  sendNow,
  retry,
  processDue
};

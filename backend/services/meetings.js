const mongoose = require('mongoose');
const { default: ical, ICalCalendarMethod, ICalEventStatus } = require('ical-generator');
const Meeting = require('../models/Meeting');
const User = require('../models/User');
const Lead = require('../models/Lead');
const Investor = require('../models/Investor');
const Client = require('../models/Client');
const { generateMeetingRoom, isValidMeetingRoom } = require('../utils/meetingLink');
const { escapeHtml, isValidEmail } = require('../utils/broadcastEmail');
const { escapeRegex } = require('../utils/helpers');
const attendance = require('./attendance');

const MAX_PARTICIPANTS = 50;

function httpError(statusCode, message, errors) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.isOperational = true;
  if (errors) err.errors = errors;
  return err;
}

const normEmail = (e) => String(e || '').trim().toLowerCase();
const fullName = (r) => `${r.firstName || ''} ${r.lastName || ''}`.trim();

// Real email is sent through the app's existing email wrapper (Amazon SES), loaded lazily.
const defaultMailer = (options) => require('../utils/emailService').sendEmail(options);

// ---------------------------------------------------------------------------------------------
// Dates: the calendar is a query against our own Meeting collection, grouped by LOCAL day in the viewer's timezone.
// ---------------------------------------------------------------------------------------------
const validTimeZone = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; } };

function dayKey(date, tz) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function serialize(m, { detailed = false } = {}) {
  const base = {
    id: String(m._id),
    title: m.title,
    startTime: m.startTime.toISOString(),
    endTime: m.endTime.toISOString(),
    timezone: m.timezone,
    status: m.status,
  };
  if (!detailed) return base;
  return {
    ...base,
    meetingLink: m.meetingLink || null,
    internalParticipants: (m.internalParticipants || []).map((p) => ({ name: p.name, email: p.email, user: p.user ? String(p.user) : null })),
    externalParticipants: (m.externalParticipants || []).map((p) => ({
      name: p.name, email: p.email, sourceType: p.sourceType,
      id: p.lead ? String(p.lead) : p.investor ? String(p.investor) : null,
      client: p.client ? String(p.client) : null, contact: p.contact ? String(p.contact) : null
    })),
    createdBy: m.createdBy && m.createdBy.firstName ? { id: String(m.createdBy._id), name: fullName(m.createdBy) } : (m.createdBy ? { id: String(m.createdBy) } : null),
    invites: m.invites || [],
    links: { lead: m.lead ? String(m.lead) : null, investor: m.investor ? String(m.investor) : null, client: m.client ? String(m.client) : null, board: m.board ? String(m.board) : null },
  };
}

// One person's meetings: those they take part in, and those they organised (a creator who picked other participants is
// not listed among them). No user means everyone's.
// `users` is a comma-separated list; `user` is one id. A meeting is kept when any of them is in it.
const ofUsers = (user, users) => {
  const ids = [...new Set([user, ...String(users || '').split(',')].filter(Boolean))];
  return ids.length ? { $or: [{ 'internalParticipants.user': { $in: ids } }, { createdBy: { $in: ids } }] } : {};
};

// Who the views can be filtered by. Names and job only: no email, role or permissions.
// With `date`, each also has `dayStatus` (on_leave, day_off or wfh, else null) once attendance is switched on, so nobody
// books someone who is away. The leave type and reason are never read into the answer.
async function people({ date } = {}) {
  const rows = await User.find({ isActive: true, isServiceAccount: { $ne: true } })
    .select('firstName lastName jobRole avatar createdAt').sort({ firstName: 1, lastName: 1, _id: 1 }).lean();
  const policy = date ? await attendance.getPolicy() : null;
  const dayOf = policy?.startDate ? await attendance.loadDays({ users: rows, from: date, to: date, policy, now: new Date() }) : null;
  return rows.map(({ createdAt, ...p }) => {
    if (!dayOf) return p;
    const day = dayOf({ ...p, createdAt }, date);
    const away = day.status === 'on_leave' || day.status === 'day_off' ? day.status : null;
    return { ...p, dayStatus: away || (day.wfh ? 'wfh' : null) };
  });
}

// Everyone with calendar access sees every meeting. Cancelled meetings are not shown.
async function month({ year, month: monthNum, tz, user, users }) {
  const zone = validTimeZone(tz) ? tz : 'UTC';
  const y = parseInt(year);
  const m = parseInt(monthNum);
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12)) throw httpError(400, 'Invalid month');
  const from = new Date(Date.UTC(y, m - 1, 1) - 1.5 * DAY_MS);
  const to = new Date(Date.UTC(y, m, 1) + 1.5 * DAY_MS);
  const rows = await Meeting.find({ status: 'scheduled', startTime: { $gte: from, $lt: to }, ...ofUsers(user, users) }).select('title startTime endTime timezone status').sort({ startTime: 1 }).lean();
  const prefix = `${y}-${String(m).padStart(2, '0')}-`;
  const days = {};
  for (const r of rows) {
    const key = dayKey(r.startTime, zone);
    if (!key.startsWith(prefix)) continue;
    (days[key] = days[key] || []).push(serialize(r));
  }
  return { year: y, month: m, timezone: zone, days };
}

async function day({ date, tz, user, users }) {
  const zone = validTimeZone(tz) ? tz : 'UTC';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw httpError(400, 'Invalid date');
  const mid = new Date(`${date}T12:00:00Z`);
  const rows = await Meeting.find({ status: 'scheduled', startTime: { $gte: new Date(mid.getTime() - 1.5 * DAY_MS), $lt: new Date(mid.getTime() + 1.5 * DAY_MS) }, ...ofUsers(user, users) })
    .populate('createdBy', 'firstName lastName').sort({ startTime: 1 }).lean();
  return { date, timezone: zone, items: rows.filter((r) => dayKey(r.startTime, zone) === date).map((r) => serialize(r, { detailed: true })) };
}

// ---------------------------------------------------------------------------------------------
// Participant picker: Leads, Investors and Client contacts in one search. Archived/inactive records are excluded.
// ---------------------------------------------------------------------------------------------
async function searchContacts({ q, limit = 8 }) {
  const term = String(q || '').trim().slice(0, 100);
  if (term.length < 2) return [];
  const rx = { $regex: escapeRegex(term), $options: 'i' };
  const lim = Math.min(Math.max(parseInt(limit) || 8, 1), 20);
  const nameOr = [{ firstName: rx }, { lastName: rx }, { email: rx }, { company: rx }];

  const [leads, investors, clients] = await Promise.all([
    Lead.find({ isActive: true, $or: nameOr }).select('firstName lastName email company entityType').sort({ createdAt: -1 }).limit(lim).lean(),
    Investor.find({ isActive: true, $or: nameOr }).select('firstName lastName email company entityType').sort({ createdAt: -1 }).limit(lim).lean(),
    Client.find({ isActive: { $ne: false }, contacts: { $elemMatch: { $or: [{ firstName: rx }, { lastName: rx }, { email: rx }] } } })
      .select('companyName contacts').limit(lim).lean(),
  ]);

  const items = [];
  const rec = (sourceType, r) => ({
    sourceType, id: String(r._id), name: fullName(r) || r.company, email: normEmail(r.email),
    subtitle: r.entityType === 'company' ? 'Company' : r.company || '',
  });
  leads.forEach((r) => items.push(rec('lead', r)));
  investors.forEach((r) => items.push(rec('investor', r)));
  for (const c of clients) {
    for (const ct of c.contacts || []) {
      const hay = `${ct.firstName} ${ct.lastName} ${ct.email}`.toLowerCase();
      if (!hay.includes(term.toLowerCase())) continue; // only the contacts that actually matched, not the whole client
      items.push({ sourceType: 'client_contact', id: String(ct._id), client: String(c._id), contact: String(ct._id), name: fullName(ct), email: normEmail(ct.email), subtitle: c.companyName });
    }
  }
  return items.filter((i) => isValidEmail(i.email));
}

// ---------------------------------------------------------------------------------------------
// Participants: names/emails of Users, Leads, Investors and Client contacts are always re-read from the database
// (a client can't claim "this is lead X" with a different email). Only manual entries use the supplied text.
// ---------------------------------------------------------------------------------------------
async function resolveParticipants(input, creator, { reservedEmails = [], defaultToCreator = true } = {}) {
  const internal = [];
  const external = [];
  // emails already held by the part of the meeting that is not being replaced count as taken (invite each person once)
  const seen = new Set(reservedEmails);
  const take = (email) => { if (seen.has(email)) return false; seen.add(email); return true; };

  const userIds = (input.internalParticipants || []).map((p) => p.user).filter((id) => mongoose.isValidObjectId(id));
  const users = userIds.length ? await User.find({ _id: { $in: userIds }, isActive: true }).select('firstName lastName email').lean() : [];
  for (const id of userIds) {
    const u = users.find((x) => String(x._id) === String(id));
    if (!u) throw httpError(400, 'One of the selected team members is no longer available', [{ field: 'internalParticipants', message: 'A selected team member is no longer available' }]);
    const email = normEmail(u.email);
    if (take(email)) internal.push({ user: u._id, name: fullName(u), email });
  }

  for (const p of input.externalParticipants || []) {
    const bad = (message) => httpError(400, message, [{ field: 'externalParticipants', message }]);
    if (p.sourceType === 'lead' || p.sourceType === 'investor') {
      const Model = p.sourceType === 'lead' ? Lead : Investor;
      const r = mongoose.isValidObjectId(p.id) ? await Model.findOne({ _id: p.id, isActive: true }).select('firstName lastName email company').lean() : null;
      if (!r) throw bad(`A selected ${p.sourceType} is no longer available`);
      const email = normEmail(r.email);
      if (!isValidEmail(email)) throw bad(`${fullName(r) || r.company} has no valid email address`);
      if (take(email)) external.push({ sourceType: p.sourceType, [p.sourceType]: r._id, name: fullName(r) || r.company, email });
    } else if (p.sourceType === 'client_contact') {
      const c = mongoose.isValidObjectId(p.client) ? await Client.findOne({ _id: p.client, isActive: { $ne: false } }).select('contacts companyName').lean() : null;
      const ct = c && (c.contacts || []).find((x) => String(x._id) === String(p.contact));
      if (!ct) throw bad('A selected client contact is no longer available');
      const email = normEmail(ct.email);
      if (!isValidEmail(email)) throw bad(`${fullName(ct)} has no valid email address`);
      if (take(email)) external.push({ sourceType: 'client_contact', client: c._id, contact: ct._id, name: fullName(ct), email });
    } else {
      const email = normEmail(p.email);
      if (!isValidEmail(email)) throw bad(`"${p.email}" isn't a valid email address`);
      if (take(email)) external.push({ sourceType: 'manual', name: String(p.name || '').trim() || email, email });
    }
  }

  // Every meeting needs at least one participant: default to the creator.
  if (defaultToCreator && internal.length + external.length === 0) {
    const email = normEmail(creator.email);
    internal.push({ user: creator._id, name: fullName(creator), email });
  }
  if (internal.length + external.length + reservedEmails.length > MAX_PARTICIPANTS) {
    throw httpError(400, `A meeting can have up to ${MAX_PARTICIPANTS} participants`, [{ field: 'participants', message: `Up to ${MAX_PARTICIPANTS} participants` }]);
  }
  return { internal, external };
}

// ---------------------------------------------------------------------------------------------
// Calendar invite (.ics) + email
// ---------------------------------------------------------------------------------------------
function buildIcs({ meeting, method, sequence, organizer, attendees }) {
  const cancel = method === 'CANCEL';
  const cal = ical({ prodId: { company: 'Flare Technologies', product: 'Flare CRM' }, method: cancel ? ICalCalendarMethod.CANCEL : ICalCalendarMethod.REQUEST });
  const lines = [];
  if (meeting.meetingLink) lines.push(`Join the video meeting: ${meeting.meetingLink}`);
  lines.push(`Organised by ${organizer.name || organizer.email}`);
  cal.createEvent({
    id: `${meeting._id}@flare-crm`, // same UID on every update/cancel so calendar apps replace the right event
    sequence,
    start: meeting.startTime,
    end: meeting.endTime,
    summary: meeting.title,
    description: lines.join('\n'),
    location: meeting.meetingLink || undefined,
    url: meeting.meetingLink || undefined,
    status: cancel ? ICalEventStatus.CANCELLED : ICalEventStatus.CONFIRMED,
    organizer: { name: organizer.name || organizer.email, email: organizer.email },
    attendees: attendees.map((a) => ({ name: a.name || a.email, email: a.email, rsvp: !cancel })),
  });
  return cal.toString();
}

function inviteEmail({ meeting, cancelled, organizerName }) {
  const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: meeting.timezone }).format(meeting.startTime);
  const t = escapeHtml(meeting.title);
  const link = meeting.meetingLink ? escapeHtml(meeting.meetingLink) : null;
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#333;max-width:560px">
    <h2 style="margin:0 0 8px">${cancelled ? 'Meeting cancelled' : 'Meeting invitation'}: ${t}</h2>
    <p style="margin:0 0 4px"><strong>When:</strong> ${escapeHtml(when)} (${escapeHtml(meeting.timezone)})</p>
    <p style="margin:0 0 12px"><strong>Organiser:</strong> ${escapeHtml(organizerName)}</p>
    ${cancelled ? '<p>This meeting has been cancelled. If your calendar app supports it, the event will be removed automatically.</p>'
      : link ? `<p><a href="${link}" style="background:#0a1f3f;color:#edbc5c;padding:10px 20px;text-decoration:none;border-radius:5px">Join video meeting</a></p><p style="font-size:13px;color:#666">Or open ${link}</p>` : ''}
    ${cancelled ? '' : '<p style="font-size:13px;color:#666">The attached calendar file adds this meeting to your calendar.</p>'}
  </div>`;
  const text = `${cancelled ? 'Meeting cancelled' : 'Meeting invitation'}: ${meeting.title}\nWhen: ${when} (${meeting.timezone})\nOrganiser: ${organizerName}${!cancelled && meeting.meetingLink ? `\nJoin: ${meeting.meetingLink}` : ''}`;
  return { html, text, subject: `${cancelled ? 'Cancelled: ' : 'Invitation: '}${meeting.title}` };
}

// One email per participant (so a failure is attributable), each with the same .ics attached.
async function sendInvites({ meeting, organizer, method, sequence, mailer, recipients }) {
  const everyone = [...meeting.internalParticipants, ...meeting.externalParticipants].map((p) => ({ name: p.name, email: p.email }));
  const targets = recipients || everyone;
  // A CANCEL only concerns the people being cancelled; a REQUEST always lists everyone attending
  const attendees = method === 'CANCEL' ? targets : everyone;
  const ics = buildIcs({ meeting, method, sequence, organizer, attendees });
  const { html, text, subject } = inviteEmail({ meeting, cancelled: method === 'CANCEL', organizerName: organizer.name || organizer.email });
  const results = [];
  for (const a of targets) {
    try {
      const r = await mailer({
        to: a.email, subject, html, text,
        attachments: [{ filename: 'invite.ics', content: Buffer.from(ics, 'utf8'), contentType: `text/calendar; charset=utf-8; method=${method}` }],
      });
      results.push(r && r.success === false ? { email: a.email, status: 'failed', error: String(r.error || 'Email could not be sent').slice(0, 300) } : { email: a.email, status: 'sent' });
    } catch (e) {
      results.push({ email: a.email, status: 'failed', error: String(e.message || 'Email could not be sent').slice(0, 300) });
    }
  }
  return results;
}

// ---------------------------------------------------------------------------------------------
// Cross-linking: a meeting also shows up on the records it involves (their own activity timelines).
// Best effort: a logging problem must never undo or fail a meeting that was created.
// ---------------------------------------------------------------------------------------------
function linkedRecords(meeting) {
  const lead = new Set(); const investor = new Set(); const client = new Set();
  if (meeting.lead) lead.add(String(meeting.lead));
  if (meeting.investor) investor.add(String(meeting.investor));
  if (meeting.client) client.add(String(meeting.client));
  for (const p of meeting.externalParticipants || []) {
    if (p.lead) lead.add(String(p.lead));
    if (p.investor) investor.add(String(p.investor));
    if (p.client) client.add(String(p.client));
  }
  return { lead: [...lead], investor: [...investor], client: [...client] };
}

async function logOnRecords(meeting, userId, kind) {
  const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: meeting.timezone }).format(meeting.startTime);
  const cancelled = kind === 'cancelled';
  const updated = kind === 'updated';
  const text = cancelled ? `Meeting cancelled: "${meeting.title}" (was ${when})`
    : updated ? `Meeting updated: "${meeting.title}" now on ${when}`
      : `Meeting scheduled: "${meeting.title}" on ${when}`;
  const { lead, investor, client } = linkedRecords(meeting);
  const ops = [];
  if (lead.length) ops.push(Lead.updateMany({ _id: { $in: lead } }, { $push: { activities: { type: cancelled || updated ? 'status_change' : 'meeting', description: text, user: userId } } }));
  // Investor activities only allow note/call/email/meeting
  if (investor.length) ops.push(Investor.updateMany({ _id: { $in: investor } }, { $push: { activities: { type: cancelled || updated ? 'note' : 'meeting', description: text, user: userId } } }));
  if (client.length) ops.push(Client.updateMany({ _id: { $in: client } }, { $push: { communicationLog: { type: cancelled ? 'other' : 'video_call', subject: cancelled ? `Cancelled: ${meeting.title}` : updated ? `Updated: ${meeting.title}` : meeting.title, description: text, user: userId } } }));
  const settled = await Promise.allSettled(ops);
  settled.filter((s) => s.status === 'rejected').forEach((s) => console.error('Could not log meeting on a record:', s.reason && s.reason.message));
}

// ---------------------------------------------------------------------------------------------
// Create / cancel
// ---------------------------------------------------------------------------------------------
// Used by the form's "Generate meeting link" button, before the meeting is saved. Instant: nothing is called or stored.
function generateRoom() {
  return generateMeetingRoom();
}

const invalidLink = () => httpError(400, 'The meeting link is not valid. Generate it again.', [{ field: 'meetingLink', message: 'The meeting link is not valid. Generate it again.' }]);

async function create(actor, input, opts = {}) {
  const mailer = opts.mailer || defaultMailer;
  const now = (opts.now || (() => new Date()))();

  const start = new Date(input.startTime);
  const end = new Date(input.endTime);
  if (isNaN(start) || isNaN(end) || end <= start) throw httpError(400, 'The end time must be after the start time', [{ field: 'endTime', message: 'The end time must be after the start time' }]);
  if (end.getTime() - start.getTime() > DAY_MS) throw httpError(400, 'A meeting can be at most 24 hours long', [{ field: 'endTime', message: 'A meeting can be at most 24 hours long' }]);
  if (end <= now) throw httpError(400, 'That meeting has already ended', [{ field: 'startTime', message: 'Choose a time in the future' }]);
  if (!validTimeZone(input.timezone)) throw httpError(400, 'Invalid time zone', [{ field: 'timezone', message: 'Invalid time zone' }]);

  const { internal, external } = await resolveParticipants(input, actor);

  // The link: use the one generated in the form (checked), otherwise build one from the meeting's own id.
  const _id = new mongoose.Types.ObjectId();
  let room;
  if (input.meetingLink || input.meetingRoomName) {
    if (!isValidMeetingRoom(input.meetingLink, input.meetingRoomName)) throw invalidLink();
    room = { url: input.meetingLink, name: input.meetingRoomName };
  } else {
    room = generateMeetingRoom(_id);
  }

  const meeting = await Meeting.create({
    _id,
    title: input.title,
    date: new Date(`${dayKey(start, input.timezone)}T00:00:00Z`),
    startTime: start, endTime: end, timezone: input.timezone,
    meetingLink: room.url, meetingRoomName: room.name,
    internalParticipants: internal, externalParticipants: external,
    lead: input.lead || undefined, investor: input.investor || undefined, client: input.client || undefined, board: input.board || undefined,
    createdBy: actor._id,
  });

  const organizer = { name: fullName(actor), email: normEmail(actor.email) };
  const invites = await sendInvites({ meeting, organizer, method: 'REQUEST', sequence: 0, mailer });
  await Meeting.updateOne({ _id: meeting._id }, { $set: { invites } });
  await logOnRecords(meeting, actor._id, 'scheduled');

  const saved = await Meeting.findById(meeting._id).populate('createdBy', 'firstName lastName').lean();
  return { meeting: serialize(saved, { detailed: true }), inviteFailures: invites.filter((i) => i.status === 'failed').length };
}

// Reschedule / edit. Anything the participants' calendars show (title, time, link) is re-sent as an UPDATED invite for
// the same event (same UID, higher SEQUENCE) so calendar apps replace it instead of adding a duplicate. People removed
// get a cancellation; people added get their first invite. A participants-only change doesn't re-email everyone.
async function update(actor, id, input, opts = {}) {
  const mailer = opts.mailer || defaultMailer;
  const now = (opts.now || (() => new Date()))();

  const existing = await Meeting.findById(id);
  if (!existing) throw httpError(404, 'Meeting not found');
  if (existing.status === 'cancelled') throw httpError(409, "A cancelled meeting can't be edited");
  if (existing.endTime <= now) throw httpError(409, 'This meeting has already ended and can no longer be edited');

  const start = input.startTime !== undefined ? new Date(input.startTime) : existing.startTime;
  const end = input.endTime !== undefined ? new Date(input.endTime) : existing.endTime;
  const timezone = input.timezone !== undefined ? input.timezone : existing.timezone;
  const title = input.title !== undefined ? input.title : existing.title;
  if (isNaN(start) || isNaN(end) || end <= start) throw httpError(400, 'The end time must be after the start time', [{ field: 'endTime', message: 'The end time must be after the start time' }]);
  if (end.getTime() - start.getTime() > DAY_MS) throw httpError(400, 'A meeting can be at most 24 hours long', [{ field: 'endTime', message: 'A meeting can be at most 24 hours long' }]);
  if (end <= now) throw httpError(400, 'That meeting would already be over', [{ field: 'startTime', message: 'Choose a time in the future' }]);
  if (!validTimeZone(timezone)) throw httpError(400, 'Invalid time zone', [{ field: 'timezone', message: 'Invalid time zone' }]);

  // Participants: only the part that was sent is replaced (and re-read from the database)
  let internal = existing.internalParticipants.map((p) => p.toObject());
  let external = existing.externalParticipants.map((p) => p.toObject());
  const replaceInternal = input.internalParticipants !== undefined;
  const replaceExternal = input.externalParticipants !== undefined;
  if (replaceInternal || replaceExternal) {
    const keptEmails = [...(replaceInternal ? [] : internal) , ...(replaceExternal ? [] : external)].map((p) => p.email);
    const creator = (await User.findById(existing.createdBy).select('firstName lastName email').lean()) || actor;
    const resolved = await resolveParticipants(
      { internalParticipants: replaceInternal ? input.internalParticipants : [], externalParticipants: replaceExternal ? input.externalParticipants : [] },
      creator,
      { reservedEmails: keptEmails, defaultToCreator: false }
    );
    if (replaceInternal) internal = resolved.internal;
    if (replaceExternal) external = resolved.external;
    if (internal.length + external.length === 0) {
      const email = normEmail(creator.email);
      internal = [{ user: creator._id, name: fullName(creator), email }]; // a meeting always has someone
    }
  }

  // Link: keep the room, or switch to a freshly generated one (validated)
  let room = { url: existing.meetingLink, name: existing.meetingRoomName };
  const roomChanged = Boolean(input.meetingLink) && input.meetingRoomName !== existing.meetingRoomName;
  if (roomChanged) {
    if (!isValidMeetingRoom(input.meetingLink, input.meetingRoomName)) throw invalidLink();
    room = { url: input.meetingLink, name: input.meetingRoomName };
  }

  // Atomic and ordered: if someone else edited/cancelled in the meantime the sequence moved and this refuses
  const updated = await Meeting.findOneAndUpdate(
    { _id: id, status: 'scheduled', sequence: existing.sequence },
    {
      $set: {
        title, startTime: start, endTime: end, timezone,
        date: new Date(`${dayKey(start, timezone)}T00:00:00Z`),
        meetingLink: room.url, meetingRoomName: room.name,
        internalParticipants: internal, externalParticipants: external,
        ...(input.lead !== undefined ? { lead: input.lead || undefined } : {}),
        ...(input.investor !== undefined ? { investor: input.investor || undefined } : {}),
        ...(input.client !== undefined ? { client: input.client || undefined } : {}),
        ...(input.board !== undefined ? { board: input.board || undefined } : {}),
      },
      $inc: { sequence: 1 },
    },
    { new: true }
  );
  if (!updated) throw httpError(409, 'This meeting was changed by someone else. Reload it and try again.');

  // Who needs to hear about what
  const oldEmails = new Set([...existing.internalParticipants, ...existing.externalParticipants].map((p) => p.email));
  const current = [...updated.internalParticipants, ...updated.externalParticipants];
  const newEmails = new Set(current.map((p) => p.email));
  const added = current.filter((p) => !oldEmails.has(p.email)).map((p) => ({ name: p.name, email: p.email }));
  const removed = [...existing.internalParticipants, ...existing.externalParticipants].filter((p) => !newEmails.has(p.email)).map((p) => ({ name: p.name, email: p.email }));
  const detailsChanged = title !== existing.title || start.getTime() !== existing.startTime.getTime() || end.getTime() !== existing.endTime.getTime()
    || timezone !== existing.timezone || room.url !== existing.meetingLink;

  const creatorDoc = await User.findById(updated.createdBy).select('firstName lastName email').lean();
  const organizer = { name: fullName(creatorDoc || actor), email: normEmail((creatorDoc || actor).email) };
  const results = [];
  const toUpdate = detailsChanged ? current.map((p) => ({ name: p.name, email: p.email })) : added;
  if (toUpdate.length) results.push(...await sendInvites({ meeting: updated, organizer, method: 'REQUEST', sequence: updated.sequence, mailer, recipients: toUpdate }));
  if (removed.length) await sendInvites({ meeting: updated, organizer, method: 'CANCEL', sequence: updated.sequence, mailer, recipients: removed });

  // Keep the per-person invite status current: drop people who are gone, overwrite those just emailed
  const byEmail = new Map((updated.invites || []).filter((i) => newEmails.has(i.email)).map((i) => [i.email, i.toObject ? i.toObject() : i]));
  results.forEach((r) => byEmail.set(r.email, r));
  await Meeting.updateOne({ _id: id }, { $set: { invites: [...byEmail.values()] } });

  const before = { ...existing.toObject(), externalParticipants: [...existing.externalParticipants.map((p) => p.toObject()), ...updated.externalParticipants.map((p) => p.toObject())] };
  await logOnRecords({ ...updated.toObject(), lead: updated.lead || before.lead, externalParticipants: before.externalParticipants }, actor._id, 'updated');

  const saved = await Meeting.findById(id).populate('createdBy', 'firstName lastName').lean();
  return {
    meeting: serialize(saved, { detailed: true }),
    inviteFailures: results.filter((r) => r.status === 'failed').length,
    notified: { updated: detailsChanged ? toUpdate.length : 0, added: detailsChanged ? 0 : added.length, removed: removed.length },
  };
}

async function cancel(actor, id, opts = {}) {
  const mailer = opts.mailer || defaultMailer;
  // Atomic: only a scheduled meeting can be cancelled, and only once (a double click can't send two cancellations)
  const meeting = await Meeting.findOneAndUpdate(
    { _id: id, status: 'scheduled' },
    { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: actor._id }, $inc: { sequence: 1 } },
    { new: true }
  );
  if (!meeting) {
    const existing = await Meeting.findById(id).select('status').lean();
    if (!existing) throw httpError(404, 'Meeting not found');
    throw httpError(409, 'This meeting is already cancelled');
  }
  const creator = await User.findById(meeting.createdBy).select('firstName lastName email').lean();
  const organizer = { name: fullName(creator || actor), email: normEmail((creator || actor).email) };
  // CANCEL for the same UID with a higher sequence: calendar apps remove the original event
  const results = await sendInvites({ meeting, organizer, method: 'CANCEL', sequence: meeting.sequence, mailer });
  await logOnRecords(meeting, actor._id, 'cancelled');
  return { id: String(meeting._id), status: 'cancelled', notified: results.filter((r) => r.status === 'sent').length, notifyFailures: results.filter((r) => r.status === 'failed').length };
}

module.exports = {
  people, month, day, searchContacts, generateRoom, create, update, cancel,
  // exported for tests
  buildIcs, dayKey, validTimeZone, resolveParticipants,
};

// Calendar meetings: participants, invites (.ics), timezone grouping, cancellation, cross-linking, permissions,
// and the Jitsi meeting-link helper. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.JWT_SECRET = 'x'.repeat(32);
require('../models');

const Meeting = require('../models/Meeting');
const Lead = require('../models/Lead');
const Investor = require('../models/Investor');
const Client = require('../models/Client');
const User = require('../models/User');
const meetings = require('../services/meetings');
const { generateMeetingRoom, isValidMeetingRoom } = require('../utils/meetingLink');

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([Meeting.deleteMany({}), Lead.deleteMany({}), Investor.deleteMany({}), Client.deleteMany({}), User.deleteMany({})]);
});

// ---- fakes ---------------------------------------------------------------------------------------
function fakeMailer(failFor = []) {
  const sent = [];
  const fn = async (o) => {
    sent.push(o);
    return failFor.includes(o.to) ? { success: false, error: 'mailbox full: provider detail' } : { success: true };
  };
  fn.sent = sent;
  return fn;
}
const icsOf = (mail) => mail.attachments[0].content.toString('utf8');

const mkUser = (email, over = {}) => User.create({ firstName: 'Una', lastName: email.split('@')[0], email, password: 'secret12', role: 'superadmin', ...over });
const lead = (email, over = {}) => Lead.create({ firstName: 'Lee', lastName: 'Lead', email, company: 'Co', category: 'general_marketing', ...over });
const inv = (email) => Investor.create({ firstName: 'Ina', lastName: 'Inv', email });
async function mkClient() {
  const contactId = new mongoose.Types.ObjectId();
  const clientId = new mongoose.Types.ObjectId();
  await Client.collection.insertOne({ _id: clientId, companyName: 'Globex', isActive: true, contacts: [
    { _id: contactId, firstName: 'Carla', lastName: 'Client', email: 'carla@globex.com' },
    { _id: new mongoose.Types.ObjectId(), firstName: 'Other', lastName: 'Person', email: 'other@globex.com' },
  ], communicationLog: [] });
  return { clientId, contactId };
}

const inHours = (h) => new Date(Date.now() + h * 3_600_000);
const base = () => ({ title: 'Quarterly sync', startTime: inHours(24).toISOString(), endTime: inHours(25).toISOString(), timezone: 'Asia/Kolkata' });
const make = (actor, over, opts) => meetings.create(actor, { ...base(), ...over }, { mailer: fakeMailer(), ...opts });

// ---- creating ----------------------------------------------------------------------------------------
test('creates a meeting with a link, emails every participant a calendar invite, and logs it on their records', async () => {
  const creator = await mkUser('boss@flare.com');
  const colleague = await mkUser('col@flare.com');
  const l = await lead('lead@x.com');
  const i = await inv('inv@x.com');
  const { clientId, contactId } = await mkClient();
  const mailer = fakeMailer();

  const { meeting, inviteFailures } = await meetings.create(creator, {
    ...base(),
    internalParticipants: [{ user: String(colleague._id) }],
    externalParticipants: [
      { sourceType: 'lead', id: String(l._id) },
      { sourceType: 'investor', id: String(i._id) },
      { sourceType: 'client_contact', client: String(clientId), contact: String(contactId) },
      { sourceType: 'manual', name: 'Guest', email: 'Guest@Outside.com' },
    ],
  }, { mailer });

  assert.equal(inviteFailures, 0);
  assert.match(meeting.meetingLink, new RegExp('^https://meet\\.jit\\.si/flarecrm-' + meeting.id + '-[0-9a-f]{8}$')); // built from the meeting's own id, no external call
  assert.deepEqual(mailer.sent.map((m) => m.to).sort(), ['carla@globex.com', 'col@flare.com', 'guest@outside.com', 'inv@x.com', 'lead@x.com']);

  const ics = icsOf(mailer.sent[0]);
  assert.match(ics, /METHOD:REQUEST/);
  assert.match(ics, new RegExp(`UID:${meeting.id}@flare-crm`));
  assert.match(ics, /SUMMARY:Quarterly sync/);
  assert.ok(ics.includes(meeting.meetingLink)); // the link is in the .ics (LOCATION/DESCRIPTION)
  assert.ok(mailer.sent[0].html.includes(meeting.meetingLink) && mailer.sent[0].text.includes(meeting.meetingLink)); // and in the email body
  assert.equal((ics.match(/ATTENDEE/g) || []).length, 5);
  assert.match(mailer.sent[0].attachments[0].contentType, /method=REQUEST/);

  // the meeting appears on each record's own timeline
  assert.match((await Lead.findById(l._id)).activities.at(-1).description, /Meeting scheduled: "Quarterly sync"/);
  assert.equal((await Lead.findById(l._id)).activities.at(-1).type, 'meeting');
  assert.equal((await Investor.findById(i._id)).activities.at(-1).type, 'meeting');
  const client = await Client.collection.findOne({ _id: clientId });
  assert.equal(client.communicationLog.length, 1);
  assert.equal(client.communicationLog[0].type, 'video_call');
});

test('with no participants the creator is added; duplicate emails are invited once', async () => {
  const creator = await mkUser('boss@flare.com');
  const mailer = fakeMailer();
  const { meeting } = await make(creator, {}, { mailer });
  assert.deepEqual(meeting.internalParticipants.map((p) => p.email), ['boss@flare.com']);
  assert.equal(mailer.sent.length, 1);

  const l = await lead('same@x.com');
  const m2 = fakeMailer();
  await make(creator, { internalParticipants: [{ user: String(creator._id) }, { user: String(creator._id) }], externalParticipants: [{ sourceType: 'lead', id: String(l._id) }, { sourceType: 'manual', name: 'Dup', email: 'SAME@x.com' }] }, { mailer: m2 });
  assert.deepEqual(m2.sent.map((m) => m.to).sort(), ['boss@flare.com', 'same@x.com']);
});

test('CRM participants are re-read from the database: a client cannot attach a different email to a lead', async () => {
  const creator = await mkUser('boss@flare.com');
  const l = await lead('real@x.com');
  const mailer = fakeMailer();
  await make(creator, { externalParticipants: [{ sourceType: 'lead', id: String(l._id), email: 'attacker@evil.com', name: 'Fake' }] }, { mailer });
  assert.deepEqual(mailer.sent.map((m) => m.to), ['real@x.com']);
});

test('archived leads/investors, unknown records and bad manual emails are refused', async () => {
  const creator = await mkUser('boss@flare.com');
  const archived = await lead('arch@x.com', { isActive: false });
  const ghost = String(new mongoose.Types.ObjectId());
  const attempt = (externalParticipants) => make(creator, { externalParticipants });
  await assert.rejects(attempt([{ sourceType: 'lead', id: String(archived._id) }]), (e) => e.statusCode === 400 && e.errors[0].field === 'externalParticipants');
  await assert.rejects(attempt([{ sourceType: 'investor', id: ghost }]), (e) => e.statusCode === 400);
  await assert.rejects(attempt([{ sourceType: 'manual', name: 'x', email: 'not-an-email' }]), /valid email/);
  assert.equal(await Meeting.countDocuments(), 0); // nothing half-created
});

test('time rules: end after start, not already over, max 24h, valid timezone', async () => {
  const creator = await mkUser('boss@flare.com');
  const bad = (over) => make(creator, over);
  await assert.rejects(bad({ endTime: base().startTime }), (e) => e.errors[0].field === 'endTime');
  await assert.rejects(bad({ startTime: inHours(-3).toISOString(), endTime: inHours(-2).toISOString() }), /already ended/);
  await assert.rejects(bad({ endTime: inHours(60).toISOString() }), /24 hours/);
  await assert.rejects(bad({ timezone: 'Mars/Olympus' }), /time zone/i);
});

test('the link generated in the form is reused; a made-up link is refused; without one a Jitsi link is built', async () => {
  const creator = await mkUser('boss@flare.com');
  const g = meetings.generateRoom();
  assert.ok(isValidMeetingRoom(g.url, g.name));
  assert.notEqual(g.url, meetings.generateRoom().url); // unguessable: every link is different
  const { meeting } = await make(creator, { meetingLink: g.url, meetingRoomName: g.name });
  assert.equal(meeting.meetingLink, g.url);
  assert.equal((await Meeting.findById(meeting.id)).meetingRoomName, g.name);
  const { meeting: auto } = await make(creator, {});
  assert.match(auto.meetingLink, /^https:\/\/meet\.jit\.si\/flarecrm-/);
  await assert.rejects(make(creator, { meetingLink: 'https://evil.com/room', meetingRoomName: 'room' }), /link is not valid/);
  await assert.rejects(make(creator, { meetingLink: 'https://meet.jit.si.evil.com/' + g.name, meetingRoomName: g.name }), /link is not valid/);
  await assert.rejects(make(creator, { meetingLink: g.url, meetingRoomName: generateMeetingRoom().name }), /link is not valid/);
  await assert.rejects(make(creator, { meetingLink: 'https://meet.jit.si/guessable-title', meetingRoomName: 'guessable-title' }), /link is not valid/);
});

test('a failed invite email is recorded but does not fail the meeting', async () => {
  const creator = await mkUser('boss@flare.com');
  const { meeting, inviteFailures } = await make(creator, { externalParticipants: [{ sourceType: 'manual', name: 'A', email: 'a@x.com' }, { sourceType: 'manual', name: 'B', email: 'b@x.com' }] }, { mailer: fakeMailer(['b@x.com']) });
  assert.equal(inviteFailures, 1);
  const failed = meeting.invites.find((i) => i.status === 'failed');
  assert.equal(failed.email, 'b@x.com');
  assert.equal(await Meeting.countDocuments(), 1);
});

// ---- calendar views ----------------------------------------------------------------------------------------
test('month/day group meetings by the viewer\'s local day and hide cancelled ones', async () => {
  const creator = await mkUser('boss@flare.com');
  const opts = { mailer: fakeMailer() };
  // 2099-03-30 23:30 UTC = 2099-03-31 05:00 in Kolkata, still the 30th in UTC
  const late = await meetings.create(creator, { title: 'Late UTC', startTime: '2099-03-30T23:30:00Z', endTime: '2099-03-31T00:30:00Z', timezone: 'UTC' }, { ...opts, now: () => new Date('2099-01-01') });
  const early = await meetings.create(creator, { title: 'Early', startTime: '2099-03-05T05:00:00Z', endTime: '2099-03-05T06:00:00Z', timezone: 'UTC' }, { ...opts, now: () => new Date('2099-01-01') });

  const utc = await meetings.month({ year: 2099, month: 3, tz: 'UTC' });
  assert.deepEqual(Object.keys(utc.days).sort(), ['2099-03-05', '2099-03-30']);
  const ist = await meetings.month({ year: 2099, month: 3, tz: 'Asia/Kolkata' });
  assert.deepEqual(Object.keys(ist.days).sort(), ['2099-03-05', '2099-03-31']);
  assert.equal((await meetings.month({ year: 2099, month: 4, tz: 'UTC' })).days['2099-03-31'], undefined);

  const d = await meetings.day({ date: '2099-03-31', tz: 'Asia/Kolkata' });
  assert.deepEqual(d.items.map((m) => m.title), ['Late UTC']);
  assert.ok(d.items[0].meetingLink && d.items[0].internalParticipants.length === 1);
  assert.equal((await meetings.day({ date: '2099-03-31', tz: 'UTC' })).items.length, 0);

  await meetings.cancel(creator, late.meeting.id, opts);
  assert.equal((await meetings.day({ date: '2099-03-31', tz: 'Asia/Kolkata' })).items.length, 0); // cancelled meetings disappear
  assert.deepEqual(Object.keys((await meetings.month({ year: 2099, month: 3, tz: 'UTC' })).days), ['2099-03-05']);
  void early;
  await assert.rejects(meetings.month({ year: 1999, month: 13 }), /Invalid/);
  await assert.rejects(meetings.day({ date: 'tomorrow' }), /Invalid/);
});

// ---- cancelling -----------------------------------------------------------------------------------------
test('cancel: sends a CANCEL for the same UID with a higher sequence, logs it, and only works once', async () => {
  const creator = await mkUser('boss@flare.com');
  const l = await lead('lead@x.com');
  const mailer = fakeMailer();
  const { meeting } = await meetings.create(creator, { ...base(), externalParticipants: [{ sourceType: 'lead', id: String(l._id) }] }, { mailer });
  mailer.sent.length = 0;

  const res = await meetings.cancel(creator, meeting.id, { mailer });
  assert.equal(res.status, 'cancelled');
  assert.equal(res.notified, 1); // the lead (no internal participant was added, so the creator isn't invited)
  const ics = icsOf(mailer.sent[0]);
  assert.match(ics, /METHOD:CANCEL/);
  assert.match(ics, /STATUS:CANCELLED/);
  assert.match(ics, new RegExp(`UID:${meeting.id}@flare-crm`));
  assert.match(ics, /SEQUENCE:1/);
  assert.match(mailer.sent[0].subject, /^Cancelled:/);
  const acts = (await Lead.findById(l._id)).activities;
  assert.match(acts.at(-1).description, /Meeting cancelled/);
  assert.equal(acts.length, 2); // the original entry is kept, a new one is added

  await assert.rejects(meetings.cancel(creator, meeting.id, { mailer }), (e) => e.statusCode === 409);
  await assert.rejects(meetings.cancel(creator, new mongoose.Types.ObjectId(), { mailer }), (e) => e.statusCode === 404);
  assert.equal(mailer.sent.length, 1); // the second attempt sent nothing
});

// ---- editing / rescheduling -----------------------------------------------------------------------------------------
const seqOf = (mail) => Number((icsOf(mail).match(/SEQUENCE:(\d+)/) || [])[1]);
const methodOf = (mail) => (icsOf(mail).match(/METHOD:(\w+)/) || [])[1];
const uidOf = (mail) => (icsOf(mail).match(/UID:(\S+)/) || [])[1];

async function seeded() {
  const creator = await mkUser('boss@flare.com');
  const colleague = await mkUser('col@flare.com');
  const l = await lead('lead@x.com');
  const mailer = fakeMailer();
  const { meeting } = await meetings.create(creator, { ...base(), internalParticipants: [{ user: String(colleague._id) }], externalParticipants: [{ sourceType: 'lead', id: String(l._id) }] }, { mailer });
  mailer.sent.length = 0;
  return { creator, colleague, l, mailer, meeting };
}

test('reschedule: same event UID, higher SEQUENCE, everyone re-invited, the link stays, the calendar moves', async () => {
  const { creator, mailer, meeting } = await seeded();
  const newStart = inHours(48);
  const res = await meetings.update(creator, meeting.id, { startTime: newStart.toISOString(), endTime: new Date(newStart.getTime() + 3_600_000).toISOString() }, { mailer });

  assert.equal(mailer.sent.length, 2);
  for (const m of mailer.sent) { assert.equal(methodOf(m), 'REQUEST'); assert.equal(seqOf(m), 1); assert.equal(uidOf(m), `${meeting.id}@flare-crm`); assert.match(m.subject, /^Invitation:/); }
  assert.equal(res.notified.updated, 2);
  assert.equal(res.meeting.meetingLink, meeting.meetingLink); // same link

  // a second change bumps it again, so apps always order the updates correctly
  mailer.sent.length = 0;
  await meetings.update(creator, meeting.id, { title: 'Renamed' }, { mailer });
  assert.equal(seqOf(mailer.sent[0]), 2);
  assert.match(icsOf(mailer.sent[0]), /SUMMARY:Renamed/);

  const day = await meetings.day({ date: newStart.toISOString().slice(0, 10), tz: 'UTC' });
  assert.ok(day.items.some((m) => m.id === meeting.id && m.title === 'Renamed'));
  assert.equal((await Meeting.countDocuments()), 1); // edited in place, not duplicated
});

test('removed participants get a cancellation, added ones their first invite; a participants-only change does not re-email the rest', async () => {
  const { creator, colleague, l, mailer, meeting } = await seeded();
  const guest = { sourceType: 'manual', name: 'Newbie', email: 'new@x.com' };
  const res = await meetings.update(creator, meeting.id, { externalParticipants: [guest] }, { mailer }); // lead out, guest in; colleague stays

  const to = (email) => mailer.sent.filter((m) => m.to === email);
  assert.equal(to('col@flare.com').length, 0); // unchanged details + still invited: nothing sent
  assert.equal(methodOf(to('new@x.com')[0]), 'REQUEST');
  assert.equal(methodOf(to('lead@x.com')[0]), 'CANCEL');
  assert.match(to('lead@x.com')[0].subject, /^Cancelled:/);
  assert.deepEqual(res.notified, { updated: 0, added: 1, removed: 1 });
  assert.deepEqual(res.meeting.externalParticipants.map((p) => p.email), ['new@x.com']);
  assert.deepEqual(res.meeting.internalParticipants.map((p) => p.email), ['col@flare.com']); // the other group untouched
  void colleague; void l;
});

test('editing keeps the other participant group and never invites anyone twice', async () => {
  const { creator, colleague, l, mailer, meeting } = await seeded();
  // internal replaced with the same person + the creator; lead (external) untouched
  const res = await meetings.update(creator, meeting.id, { internalParticipants: [{ user: String(colleague._id) }, { user: String(creator._id) }] }, { mailer });
  assert.deepEqual(res.meeting.internalParticipants.map((p) => p.email).sort(), ['boss@flare.com', 'col@flare.com']);
  assert.deepEqual(res.meeting.externalParticipants.map((p) => p.email), ['lead@x.com']);
  assert.deepEqual(mailer.sent.map((m) => m.to), ['boss@flare.com']);
  // a CRM person already invited as external can't be added again as a manual guest
  mailer.sent.length = 0;
  const again = await meetings.update(creator, meeting.id, { externalParticipants: [{ sourceType: 'lead', id: String(l._id) }, { sourceType: 'manual', name: 'dup', email: 'LEAD@x.com' }] }, { mailer });
  assert.equal(again.meeting.externalParticipants.length, 1);
  void again;
});

test('replacing the link re-invites everyone; an invalid or foreign link is refused', async () => {
  const { creator, mailer, meeting } = await seeded();
  const fresh = meetings.generateRoom();
  const res = await meetings.update(creator, meeting.id, { meetingLink: fresh.url, meetingRoomName: fresh.name }, { mailer });
  assert.equal(res.meeting.meetingLink, fresh.url);
  assert.notEqual(fresh.url, meeting.meetingLink);
  assert.equal(mailer.sent.length, 2); // the link changed, so everyone gets the updated invite
  await assert.rejects(meetings.update(creator, meeting.id, { meetingLink: 'https://evil.com/x', meetingRoomName: 'x' }, { mailer }), /link is not valid/);
});

test('edit rules: validation, cancelled/ended meetings, archived people, unknown ids, concurrent edits', async () => {
  const { creator, l, mailer, meeting } = await seeded();
  const edit = (patch, opts) => meetings.update(creator, meeting.id, patch, { mailer, ...opts });

  await assert.rejects(edit({ endTime: new Date(Date.parse(meeting.startTime) - 3_600_000).toISOString() }), (e) => e.errors[0].field === 'endTime'); // end not after the stored start
  await assert.rejects(edit({ timezone: 'Mars/Olympus' }), /time zone/i);
  await assert.rejects(edit({ externalParticipants: [{ sourceType: 'manual', name: 'x', email: 'bad' }] }), /valid email/);
  await Lead.updateOne({ _id: l._id }, { isActive: false });
  await assert.rejects(edit({ externalParticipants: [{ sourceType: 'lead', id: String(l._id) }] }), (e) => e.statusCode === 400);
  await assert.rejects(meetings.update(creator, new mongoose.Types.ObjectId(), { title: 'x' }, { mailer }), (e) => e.statusCode === 404);
  assert.equal(mailer.sent.length, 0); // nothing was emailed for any refused edit
  assert.equal((await Meeting.findById(meeting.id)).sequence, 0); // and the event wasn't touched

  // two edits racing: exactly one wins the sequence, the other is told to reload
  const results = await Promise.allSettled([edit({ title: 'A' }), edit({ title: 'B' })]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length >= 1, true);
  const final = await Meeting.findById(meeting.id);
  assert.equal(final.sequence, results.filter((r) => r.status === 'fulfilled').length);

  // cancelled meetings can't be edited; ended ones can't either
  await meetings.cancel(creator, meeting.id, { mailer });
  await assert.rejects(edit({ title: 'late' }), (e) => e.statusCode === 409 && /cancelled/.test(e.message));
  const past = await Meeting.create({ title: 'Old', date: new Date(), startTime: inHours(-3), endTime: inHours(-2), timezone: 'UTC', createdBy: creator._id, internalParticipants: [{ user: creator._id, name: 'x', email: 'boss@flare.com' }] });
  await assert.rejects(meetings.update(creator, past._id, { title: 'x' }, { mailer }), (e) => e.statusCode === 409 && /already ended/.test(e.message));
});

test('cancelling after edits uses the next sequence number and updates are logged on the records', async () => {
  const { creator, l, mailer, meeting } = await seeded();
  await meetings.update(creator, meeting.id, { title: 'Moved', startTime: inHours(30).toISOString(), endTime: inHours(31).toISOString() }, { mailer });
  assert.match((await Lead.findById(l._id)).activities.at(-1).description, /Meeting updated: "Moved"/);
  mailer.sent.length = 0;
  await meetings.cancel(creator, meeting.id, { mailer });
  assert.equal(seqOf(mailer.sent[0]), 2); // 0 invite, 1 reschedule, 2 cancel
  assert.equal(methodOf(mailer.sent[0]), 'CANCEL');
});

test('PATCH /events/:id needs calendar.edit; the picker works for editors; empty bodies are rejected', async () => {
  const owner = await mkUser('owner@flare.com');
  const { meeting } = await make(owner, {}, {});
  await withApp(async ({ base, token }) => {
    const call = (method, url, t, body) => fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const creator = await token(['calendar.view', 'calendar.create']);
    const editor = await token(['calendar.view', 'calendar.edit']);
    assert.equal((await call('PATCH', `/events/${meeting.id}`, null, { title: 'x' })).status, 401);
    assert.equal((await call('PATCH', `/events/${meeting.id}`, creator, { title: 'x' })).status, 403);
    assert.equal((await call('GET', '/contacts/search?q=abc', editor)).status, 200);
    assert.equal((await call('PATCH', `/events/${meeting.id}`, editor, {})).status, 400);
    assert.equal((await call('PATCH', `/events/${meeting.id}`, editor, { title: '' })).status, 400);
    assert.equal((await call('PATCH', '/events/not-an-id', editor, { title: 'x' })).status, 404);
  });
});

// ---- participant search ----------------------------------------------------------------------------------------
test('search covers Leads, Investors and Client contacts, tags each hit, and skips archived records', async () => {
  await lead('sam.lead@x.com', { firstName: 'Sam' });
  await lead('sam.old@x.com', { firstName: 'Sam', isActive: false });
  await Investor.create({ firstName: 'Sam', lastName: 'Backer', email: 'sam.inv@x.com' });
  await Investor.create({ firstName: 'Sam', lastName: 'Gone', email: 'sam.gone@x.com', isActive: false });
  await Client.collection.insertOne({ companyName: 'Samco', isActive: true, contacts: [{ _id: new mongoose.Types.ObjectId(), firstName: 'Sam', lastName: 'Contact', email: 'sam.c@samco.com' }, { _id: new mongoose.Types.ObjectId(), firstName: 'Zed', lastName: 'Else', email: 'zed@other.com' }] });
  await Client.collection.insertOne({ companyName: 'Dormant', isActive: false, contacts: [{ _id: new mongoose.Types.ObjectId(), firstName: 'Sam', lastName: 'Dormant', email: 'sam.d@dormant.com' }] });

  const hits = await meetings.searchContacts({ q: 'sam' });
  assert.deepEqual(hits.map((h) => [h.sourceType, h.email]).sort(), [['client_contact', 'sam.c@samco.com'], ['investor', 'sam.inv@x.com'], ['lead', 'sam.lead@x.com']]);
  const c = hits.find((h) => h.sourceType === 'client_contact');
  assert.ok(c.client && c.contact); // carries both the contact and its parent client
  assert.deepEqual(await meetings.searchContacts({ q: 's' }), []); // too short
  assert.equal((await meetings.searchContacts({ q: '.*' })).length, 0); // regex characters are literal
});

// ---- HTTP: permissions -----------------------------------------------------------------------------------------
async function withApp(fn) {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const app = express();
  app.use(express.json());
  app.use('/api/calendar', require('../routes/calendar'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api/calendar`;
  const token = async (perms) => jwt.sign({ id: (await mkUser(`u${Math.random().toString(36).slice(2, 8)}@t.com`, { role: 'fte', permissions: perms }))._id }, process.env.JWT_SECRET);
  try { await fn({ base, token }); } finally { srv.close(); }
}

test('permissions: view to see, create to schedule/search/generate, delete to cancel; everyone with view sees all meetings', async () => {
  const owner = await mkUser('owner@flare.com');
  const { meeting } = await make(owner, {}, {});
  const day = new Date(meeting.startTime).toISOString().slice(0, 10);
  await withApp(async ({ base, token }) => {
    const viewer = await token(['calendar.view']);
    const creator = await token(['calendar.view', 'calendar.create']);
    const nobody = await token(['leads.view']);
    const call = (method, url, t, body) => fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: body ? JSON.stringify(body) : undefined });

    assert.equal((await call('GET', '/month?year=2026&month=1')).status, 401);
    assert.equal((await call('GET', '/month?year=2026&month=1', nobody)).status, 403);
    const seen = await call('GET', `/day?date=${day}&tz=UTC`, viewer); // not a participant, still sees it
    assert.equal(seen.status, 200);
    assert.ok((await seen.json()).data.items.some((m) => m.id === meeting.id));

    assert.equal((await call('GET', '/contacts/search?q=abc', viewer)).status, 403);
    assert.equal((await call('POST', '/events', viewer, {})).status, 403);
    assert.equal((await call('POST', '/room', viewer, { endTime: new Date().toISOString() })).status, 403);
    assert.equal((await call('GET', '/contacts/search?q=abc', creator)).status, 200);
    assert.equal((await call('PATCH', `/events/${meeting.id}/cancel`, creator)).status, 403); // create is not delete
    assert.equal((await call('PATCH', '/events/not-an-id/cancel', await token(['calendar.delete']))).status, 404);

    // validation errors are field-mapped
    const bad = await call('POST', '/events', creator, { title: '', startTime: 'nope', endTime: 'nope', timezone: 'UTC' });
    assert.equal(bad.status, 400);
    assert.ok((await bad.json()).errors.some((e) => e.field === 'title'));
    // link generation needs no configuration: instant, and always a valid Jitsi room
    const gen = await call('POST', '/room', creator);
    assert.equal(gen.status, 200);
    const { url, name } = (await gen.json()).data;
    assert.ok(isValidMeetingRoom(url, name));
  });
});

// ---- one person's view and the people list ------------------------------------------------------------------------
test('month and day can be narrowed to one person: meetings they are in or organised', async () => {
  const boss = await mkUser('boss@flare.com');
  const ann = await mkUser('ann@flare.com');
  const bob = await mkUser('bob@flare.com');
  const opts = { mailer: fakeMailer(), now: () => new Date('2099-01-01') };
  const add = (actor, title, hour, who) => meetings.create(actor, {
    title, startTime: `2099-03-05T${hour}:00:00Z`, endTime: `2099-03-05T${hour}:30:00Z`, timezone: 'UTC',
    internalParticipants: who.map((u) => ({ user: String(u._id) })),
  }, opts);
  await add(boss, 'With Ann', '05', [ann]);
  await add(ann, 'Ann organises', '06', [bob]);
  await add(boss, 'Without Ann', '07', [bob]);
  const dropped = await add(boss, 'Cancelled', '08', [ann]);
  await meetings.cancel(boss, dropped.meeting.id, opts);

  const titles = async (user) => {
    const d = await meetings.day({ date: '2099-03-05', tz: 'UTC', user });
    const m = await meetings.month({ year: 2099, month: 3, tz: 'UTC', user });
    assert.deepEqual((m.days['2099-03-05'] || []).map((x) => x.id), d.items.map((x) => x.id));
    return d.items.map((x) => x.title);
  };
  assert.deepEqual(await titles(String(ann._id)), ['With Ann', 'Ann organises']);
  assert.deepEqual(await titles(String(new mongoose.Types.ObjectId())), []);
  assert.deepEqual(await titles(''), ['With Ann', 'Ann organises', 'Without Ann']);
  assert.deepEqual((await meetings.day({ date: '2099-03-05', tz: 'UTC' })).items[0].internalParticipants.map((p) => p.user), [String(ann._id)]);

  await withApp(async ({ base: url, token }) => {
    const viewer = await token(['calendar.view']);
    const get = (path) => fetch(url + path, { headers: { authorization: `Bearer ${viewer}` } });
    const one = await (await get(`/day?date=2099-03-05&tz=UTC&user=${ann._id}`)).json();
    assert.deepEqual(one.data.items.map((x) => x.title), ['With Ann', 'Ann organises']);
    const month = await (await get(`/month?year=2099&month=3&tz=UTC&user=${bob._id}`)).json();
    assert.deepEqual(month.data.days['2099-03-05'].map((x) => x.title), ['Ann organises', 'Without Ann']);
    for (const bad of ['user=abc', `user=${ann._id}&user=${bob._id}`, 'user[$ne]=x']) {
      assert.equal((await get(`/day?date=2099-03-05&${bad}`)).status, 400, bad);
    }
  });
});

test('month and day can be narrowed to several people at once', async () => {
  const boss = await mkUser('boss@flare.com');
  const ann = await mkUser('ann@flare.com');
  const bob = await mkUser('bob@flare.com');
  const cy = await mkUser('cy@flare.com');
  const opts = { mailer: fakeMailer(), now: () => new Date('2099-01-01') };
  const add = (title, hour, who) => meetings.create(boss, {
    title, startTime: `2099-03-05T${hour}:00:00Z`, endTime: `2099-03-05T${hour}:30:00Z`, timezone: 'UTC',
    internalParticipants: who.map((u) => ({ user: String(u._id) })),
  }, opts);
  await add('Ann', '05', [ann]);
  await add('Bob', '06', [bob]);
  await add('Cy', '07', [cy]);
  const d = await meetings.day({ date: '2099-03-05', tz: 'UTC', users: `${ann._id},${bob._id}` });
  assert.deepEqual(d.items.map((x) => x.title), ['Ann', 'Bob']);
});

test('GET /people: active people by name, without service accounts or private fields; needs calendar.view', async () => {
  await mkUser('z@flare.com', { firstName: 'Zoe' });
  await mkUser('a@flare.com', { firstName: 'Abe' });
  await mkUser('left@flare.com', { firstName: 'Lou', isActive: false });
  await mkUser('bot@flare.com', { firstName: 'Bot', isServiceAccount: true });
  await withApp(async ({ base: url, token }) => {
    const viewer = await token(['calendar.view']);
    const get = async (t) => fetch(`${url}/people`, { headers: t ? { authorization: `Bearer ${t}` } : {} });
    assert.equal((await get()).status, 401);
    assert.equal((await get(await token(['leads.view']))).status, 403);
    const { data } = await (await get(viewer)).json();
    const names = data.map((p) => p.firstName);
    assert.deepEqual(names, [...names].sort());
    assert.ok(names.includes('Abe') && names.includes('Zoe') && !names.includes('Lou') && !names.includes('Bot'));
    for (const p of data) for (const key of Object.keys(p)) assert.ok(['_id', 'firstName', 'lastName', 'jobRole', 'avatar'].includes(key), key);
  });
});

// ---- meeting link helper -----------------------------------------------------------------------------------------
test('meeting links: Jitsi URL with the meeting id plus random bytes; only our own format validates', () => {
  const id = new mongoose.Types.ObjectId();
  const a = generateMeetingRoom(id);
  const b = generateMeetingRoom(id);
  assert.match(a.url, new RegExp('^https://meet\\.jit\\.si/flarecrm-' + id + '-[0-9a-f]{8}$'));
  assert.equal(a.url, 'https://meet.jit.si/' + a.name);
  assert.notEqual(a.url, b.url); // same meeting id, still unguessable
  assert.equal(isValidMeetingRoom(a.url, a.name), true);
  assert.equal(isValidMeetingRoom(a.url + '?x=1', a.name), false);
  assert.equal(isValidMeetingRoom('not a url', 'x'), false);
});

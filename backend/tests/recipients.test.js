// Sender allowlist, manual recipients, de-duplication across Leads / Investors / manual, and the
// individual-vs-company model. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.FROM_EMAIL = 'news@acme.in';
process.env.FROM_NAME = 'Flare Test';

const Broadcast = require('../models/Broadcast');
const BroadcastDelivery = require('../models/BroadcastDelivery');
const Lead = require('../models/Lead');
const Investor = require('../models/Investor');
const Client = require('../models/Client');
const svc = require('../services/broadcasts');
const rec = require('../services/broadcastRecipients');
const { BROADCAST_SENDERS } = require('../utils/broadcastSenders');
const { createBroadcast, updateBroadcast } = require('../validators/broadcast');
const { schemas } = require('../middleware/validate');

let mongod;
const admin = { _id: new mongoose.Types.ObjectId(), role: 'superadmin', permissions: [] };
const FAST = { pauseMs: 0 };
const SENDER = 'finance@flaretechnologies.in';

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Broadcast.init(), BroadcastDelivery.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([Broadcast.deleteMany({}), BroadcastDelivery.deleteMany({}), Lead.deleteMany({}), Investor.deleteMany({}), Client.deleteMany({})]);
});

function fakeSender() {
  const calls = [];
  const fn = async (emails, key) => {
    calls.push({ emails, key });
    return { kind: 'ok', ids: emails.map((_, i) => `id-${calls.length}-${i}`), rejected: [] };
  };
  fn.calls = calls;
  return fn;
}
const sentTo = (sender) => sender.calls.flatMap((c) => c.emails.map((e) => e.to[0])).sort();

const mkLead = (email, over = {}) => Lead.create({ firstName: 'Lee', lastName: 'Lead', email, company: 'Co', ...over });
const mkInvestor = (email, over = {}) => Investor.create({ firstName: 'Ina', lastName: 'Investor', email, ...over });
const base = { subject: 'Hi {{first_name}}', preview: 'p', content: '<p>Hello {{first_name}}</p>' };
const create = (over) => svc.create(admin, { ...base, senderEmail: SENDER, ...over });

// ---- sender ---------------------------------------------------------------------------------
test('the three approved senders are exposed; anything else is rejected by validation and by the service', async () => {
  assert.deepEqual(BROADCAST_SENDERS, ['ceo@flaretechnologies.in', 'marketing@flaretechnologies.in', 'finance@flaretechnologies.in', 'growth.lead@flaretechnologies.in']);
  for (const s of BROADCAST_SENDERS) assert.equal(createBroadcast.validate({ ...base, senderEmail: s }).error, undefined);
  assert.ok(createBroadcast.validate({ ...base, senderEmail: 'attacker@evil.com' }).error);
  assert.ok(createBroadcast.validate({ ...base, senderEmail: 'ceo@flaretechnologies.in.evil.com' }).error);
  assert.ok(updateBroadcast.validate({ senderEmail: 'karan@navaro.co.in' }).error);
  // the service is the real gate (it does not trust the validator having run)
  await assert.rejects(svc.create(admin, { ...base, senderEmail: 'x@evil.com' }), (e) => e.statusCode === 400 && e.errors[0].field === 'senderEmail');
  // case-insensitive input is normalised
  assert.equal((await create({ senderEmail: 'CEO@FlareTechnologies.in' })).senderEmail, 'ceo@flaretechnologies.in');
});

test('the chosen sender is the From of every email, including scheduled sends', async () => {
  await mkLead('a@x.com');
  await mkLead('b@x.com');
  const leadIds = (await Lead.find()).map((l) => String(l._id));
  const when = new Date(Date.now() + 3_600_000);
  const b = await create({ senderEmail: 'ceo@flaretechnologies.in', leadIds, scheduledAt: when });
  const sender = fakeSender();
  await svc.processDue({ sender, now: () => new Date(when.getTime() + 1000), ...FAST });
  assert.ok(sender.calls.length > 0);
  for (const c of sender.calls) for (const e of c.emails) assert.equal(e.from, 'Flare Test <ceo@flaretechnologies.in>');
  assert.equal((await svc.get(b.id)).fromEmail, 'ceo@flaretechnologies.in');
});

test('a tampered stored sender is refused at send time', async () => {
  const lead = await mkLead('a@x.com');
  const b = await create({ leadIds: [String(lead._id)] });
  await Broadcast.updateOne({ _id: b.id }, { $set: { senderEmail: 'ceo@evil.com' } }); // bypasses every validator
  const sender = fakeSender();
  await assert.rejects(svc.sendNow(admin, b.id, { sender, ...FAST }), (e) => e.statusCode === 400);
  assert.equal(sender.calls.length, 0);
  await Broadcast.updateOne({ _id: b.id }, { $set: { status: 'sending', audienceSnapshotAt: null } });
  await svc.processDue({ sender, ...FAST });
  assert.equal(sender.calls.length, 0);
  assert.equal((await svc.get(b.id)).status, 'failed');
});

test('scheduling or sending needs a sender and at least one recipient', async () => {
  const lead = await mkLead('a@x.com');
  const future = new Date(Date.now() + 3_600_000);
  await assert.rejects(svc.create(admin, { ...base, leadIds: [String(lead._id)], scheduledAt: future }), (e) => e.errors.some((x) => x.field === 'senderEmail'));
  await assert.rejects(create({ scheduledAt: future }), (e) => e.errors.some((x) => x.field === 'recipients'));
  // a draft may be saved incomplete
  const d = await create({ senderEmail: null });
  assert.equal(d.status, 'draft');
  await assert.rejects(svc.update(admin, d.id, { scheduledAt: future }), (e) => e.statusCode === 400);
  await assert.rejects(svc.sendNow(admin, d.id, { sender: fakeSender(), ...FAST }), (e) => e.statusCode === 400);
});

// ---- manual recipients -------------------------------------------------------------------------
test('manual field: max 10 UNIQUE addresses, normalised, invalid rejected', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `p${i}@x.com`);
  assert.equal(rec.cleanManualEmails(ten).length, 10);
  assert.equal(rec.cleanManualEmails([...ten, ' P0@X.com ', 'p1@x.com']).length, 10); // duplicates don't use slots
  assert.throws(() => rec.cleanManualEmails([...ten, 'eleven@x.com']), (e) => e.statusCode === 400 && e.errors[0].field === 'manualEmails');
  assert.throws(() => rec.cleanManualEmails(['nope']), /valid email/i);
  assert.deepEqual(rec.cleanManualEmails(['  Person@Acme.in ', 'person@acme.in']), ['person@acme.in']);
  // local-part dots / plus tags are NOT collapsed
  assert.deepEqual(rec.cleanManualEmails(['a.b@x.com', 'ab@x.com', 'ab+t@x.com']).length, 3);
});

test('manual address that is not in the CRM is sent to, without creating a Lead or Investor', async () => {
  const lead = await mkLead('lead@x.com');
  const b = await create({ manualEmails: ['stranger@outside.com'], leadIds: [String(lead._id)] });
  const sender = fakeSender();
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.deepEqual(sentTo(sender), ['lead@x.com', 'stranger@outside.com']);
  assert.equal(await Lead.countDocuments(), 1);
  assert.equal(await Investor.countDocuments(), 0);
  const rows = await BroadcastDelivery.find({ broadcast: b.id });
  assert.deepEqual(rows.map((r) => r.source).sort(), ['lead', 'manual']);
});

// ---- de-duplication: examples A-F ----------------------------------------------------------------
test('A/B/C/D/F: an address reachable through several sources gets exactly one email', async () => {
  const lead = await mkLead('person@acme.in', { firstName: 'Pat' });
  const inv = await mkInvestor('person@acme.in'); // C: same address as a Lead and an Investor
  const other = await mkInvestor('other@acme.in');
  const b = await create({
    manualEmails: ['Person@Acme.in ', 'PERSON@acme.in', ' person@acme.in', 'fresh@new.com'], // A, B, D, F, E
    leadIds: [String(lead._id)],
    investorIds: [String(inv._id), String(other._id)],
  });
  assert.deepEqual(b.audienceSummary, { manual: 2, leads: 1, investors: 2, imported: 0, unique: 3 });
  const sender = fakeSender();
  const done = await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.deepEqual(sentTo(sender), ['fresh@new.com', 'other@acme.in', 'person@acme.in']);
  assert.equal(done.recipientCount, 3);
  assert.equal(done.sentCount, 3);
  // first name is taken from the Lead (precedence Lead > Investor > manual)
  const personMail = sender.calls.flatMap((c) => c.emails).find((e) => e.to[0] === 'person@acme.in');
  assert.equal(personMail.subject, 'Hi Pat');
});

// ---- CSV-imported contacts ---------------------------------------------------------------------------
test('CSV-imported contacts are sent to once each, use the name from the file and never create CRM records', async () => {
  const lead = await mkLead('pat@acme.in', { firstName: 'Pat' });
  const b = await create({
    leadIds: [String(lead._id)],
    importedContacts: [
      { email: ' Ann@Outside.com ', name: 'Ann Smith' },
      { email: 'ann@outside.com', name: 'Duplicate Row' }, // same address again: kept once (first row wins)
      { email: 'PAT@acme.in', name: 'Someone Else' }, // already a selected Lead: the Lead wins
      { email: 'noname@outside.com', name: '' },
    ],
  });
  assert.deepEqual(b.audience.importedContacts, [
    { email: 'ann@outside.com', name: 'Ann Smith' },
    { email: 'pat@acme.in', name: 'Someone Else' },
    { email: 'noname@outside.com', name: '' },
  ]);
  assert.equal(b.audience.importedCount, 3);
  assert.deepEqual(b.audienceSummary, { manual: 0, leads: 1, investors: 0, imported: 3, unique: 3 });
  const sender = fakeSender();
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.deepEqual(sentTo(sender), ['ann@outside.com', 'noname@outside.com', 'pat@acme.in']);
  const subjects = Object.fromEntries(sender.calls.flatMap((c) => c.emails).map((e) => [e.to[0], e.subject]));
  assert.equal(subjects['ann@outside.com'], 'Hi Ann');
  assert.equal(subjects['pat@acme.in'], 'Hi Pat');
  assert.equal(await Lead.countDocuments(), 1);
  assert.equal(await Investor.countDocuments(), 0);
});

test('CSV-imported contacts: invalid addresses are rejected, and they count as recipients for scheduling', async () => {
  await assert.rejects(create({ importedContacts: [{ email: 'not-an-email', name: 'X' }] }), (e) => e.statusCode === 400 && e.errors[0].field === 'importedContacts');
  const later = new Date(Date.now() + 3_600_000);
  const b = await create({ importedContacts: [{ email: 'only@outside.com', name: 'Only' }], scheduledAt: later });
  assert.equal(b.status, 'scheduled');
  const sender = fakeSender();
  await svc.processDue({ sender, now: () => new Date(later.getTime() + 1000), ...FAST });
  assert.deepEqual(sentTo(sender), ['only@outside.com']);
  const { error } = createBroadcast.validate({ ...base, importedContacts: Array.from({ length: 5001 }, (_, i) => ({ email: `p${i}@x.com` })) });
  assert.ok(error);
});

test('a manual address that exists in the CRM (but is not selected) is still sent once and flagged as existing', async () => {
  await mkLead('known@x.com', { firstName: 'Kay' });
  const preview = await rec.resolveSelection({ manualEmails: ['KNOWN@x.com', 'unknown@x.com'] });
  assert.deepEqual(preview.existingManual, ['known@x.com']);
  assert.equal(preview.summary.unique, 2);
  const b = await create({ manualEmails: ['known@x.com'] });
  const sender = fakeSender();
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  assert.deepEqual(sentTo(sender), ['known@x.com']);
  assert.equal(sender.calls[0].emails[0].subject, 'Hi Kay');
});

test('retries and repeated actions never create a second copy', async () => {
  const lead = await mkLead('a@x.com');
  const b = await create({ manualEmails: ['a@x.com', 'b@x.com'], leadIds: [String(lead._id)] });
  const sender = fakeSender();
  await svc.sendNow(admin, b.id, { sender, ...FAST });
  await assert.rejects(svc.sendNow(admin, b.id, { sender, ...FAST }), (e) => e.statusCode === 409);
  await assert.rejects(svc.retry(admin, b.id, { sender, ...FAST }), (e) => e.statusCode === 409); // nothing failed
  await svc.processDue({ sender, now: () => new Date(Date.now() + 86_400_000), ...FAST });
  assert.deepEqual(sentTo(sender), ['a@x.com', 'b@x.com']);
  assert.equal(await BroadcastDelivery.countDocuments({ broadcast: b.id }), 2);
  // even if the audience were snapshotted twice, the unique index keeps one row per address
  await assert.rejects(BroadcastDelivery.create({ broadcast: b.id, email: 'a@x.com' }), (e) => e.code === 11000);
});

// ---- contacts changing between scheduling and delivery --------------------------------------------
test('recipients are resolved at send time: archived records are skipped, changed emails are used, bad ones reported', async () => {
  const stays = await mkLead('stays@x.com');
  const archived = await mkLead('archived@x.com');
  const moves = await mkInvestor('old@x.com');
  const gone = await mkLead('gone@x.com');
  const when = new Date(Date.now() + 3_600_000);
  const b = await create({ leadIds: [stays, archived, gone].map((l) => String(l._id)), investorIds: [String(moves._id)], scheduledAt: when });
  assert.equal(b.audienceSummary.unique, 4);

  await Lead.updateOne({ _id: archived._id }, { isActive: false });
  await Investor.updateOne({ _id: moves._id }, { email: 'new@x.com' });
  await Lead.deleteOne({ _id: gone._id });

  const sender = fakeSender();
  await svc.processDue({ sender, now: () => new Date(when.getTime() + 1000), ...FAST });
  assert.deepEqual(sentTo(sender), ['new@x.com', 'stays@x.com']);
});

test('records without a usable email are excluded and reported, never emailed', async () => {
  const good = await mkLead('good@x.com');
  const noEmail = await Lead.collection.insertOne({ firstName: 'No', lastName: 'Email', email: '', company: 'c', isActive: true });
  const badInv = await Investor.collection.insertOne({ firstName: 'Bad', lastName: 'Addr', email: 'not-an-email', isActive: true });
  const r = await rec.resolveSelection({ leadIds: [String(good._id), String(noEmail.insertedId)], investorIds: [String(badInv.insertedId)] });
  assert.equal(r.summary.unique, 1);
  assert.equal(r.summary.excluded, 2);
  assert.ok(r.excluded.every((x) => x.reason === 'no valid email address'));
});

// ---- picker: search + select-all scope ------------------------------------------------------------
test('picker searches Leads and Investors by name and email, case-insensitively, and treats input literally', async () => {
  await mkLead('ann@acme.com', { firstName: 'Ann', lastName: 'Lee' });
  await mkLead('bob@zeta.com', { firstName: 'Bob', lastName: 'Ray' });
  await mkInvestor('ann.invests@fund.com', { firstName: 'Anna', lastName: 'Fund' });
  await Investor.create({ entityType: 'company', company: 'Granite Capital', email: 'info@granite.com' });

  const byName = await rec.searchRecipients({ kind: 'lead', search: 'ANN' });
  assert.deepEqual(byName.items.map((i) => i.email), ['ann@acme.com']);
  const full = await rec.searchRecipients({ kind: 'lead', search: 'ann lee' });
  assert.equal(full.total, 1);
  const byEmail = await rec.searchRecipients({ kind: 'investor', search: 'granite.com' });
  assert.equal(byEmail.items[0].name, 'Granite Capital');
  assert.equal(byEmail.items[0].entityType, 'company');
  assert.equal((await rec.searchRecipients({ kind: 'lead', search: '.*' })).total, 0); // regex metacharacters are literal
  assert.equal((await rec.searchRecipients({ kind: 'investor', search: '' })).total, 2);
});

test('select-all scope = everything matching the tab + search that has a valid email; archived/invalid excluded', async () => {
  const cat = { category: 'general_marketing' };
  await mkLead('one@x.com', { firstName: 'Sam', ...cat });
  await mkLead('two@x.com', { firstName: 'Sam', ...cat });
  await mkLead('three@x.com', { firstName: 'Tom', ...cat });
  await mkLead('arch@x.com', { firstName: 'Sam', isActive: false, ...cat });
  await Lead.collection.insertOne({ firstName: 'Sam', lastName: 'Bad', email: 'broken', company: 'c', isActive: true, category: 'general_marketing' });
  const all = await rec.matchingRecipients({ kind: 'lead', search: '' });
  assert.deepEqual(all.items.map((i) => i.email).sort(), ['one@x.com', 'three@x.com', 'two@x.com']); // archived + invalid-email excluded
  assert.equal(all.total, 4); // the record with the broken address still counts as a match (it is shown, but not selectable)
  const sams = await rec.matchingRecipients({ kind: 'lead', search: 'sam' });
  assert.deepEqual(sams.items.map((i) => i.email).sort(), ['one@x.com', 'two@x.com']); // scope follows the search, not the whole CRM
});

// ---- individual vs company ---------------------------------------------------------------------------
test('entityType: legacy leads are individuals; a company lead needs only a company; type is fixed after creation', async () => {
  const rest = { category: 'general_marketing', phone: '+91 98765 43210', source: 'referral', servicesInterested: ['a'.repeat(24)], expectedCloseDate: '2099-01-01', nextFollowUpDate: '2099-01-01', assignedTo: 'b'.repeat(24) };
  assert.ok(schemas.createLead.validate({ firstName: 'A', email: 'a@x.com', company: 'Co', ...rest }).error); // individual needs last name
  const c = schemas.createLead.validate({ entityType: 'company', email: 'info@globex.com', company: 'Globex', ...rest });
  assert.equal(c.error, undefined);
  assert.ok(schemas.createLead.validate({ entityType: 'company', email: 'info@globex.com', ...rest }).error); // company name still required

  const company = await Lead.create({ entityType: 'company', email: 'info@globex.com', company: 'Globex' });
  assert.equal(company.fullName, 'Globex');
  // a lead saved before entityType existed
  await Lead.collection.insertOne({ firstName: 'Old', lastName: 'Timer', email: 'old@x.com', company: 'Legacy', isActive: true, stage: 'new' });
  const old = await Lead.findOne({ email: 'old@x.com' });
  assert.equal(old.entityType, 'individual'); // schema default applies on read
  assert.equal(old.fullName, 'Old Timer');
  await assert.rejects(Lead.create({ entityType: 'individual', email: 'z@x.com', company: 'Co' }), /First name is required/);
});

test('investors: individual needs names, company needs a company name; either way an email', async () => {
  assert.ok(schemas.createInvestor.validate({ email: 'a@x.com' }).error);
  assert.equal(schemas.createInvestor.validate({ firstName: 'A', lastName: 'B', email: 'a@x.com' }).error, undefined);
  assert.equal(schemas.createInvestor.validate({ entityType: 'company', company: 'Fund LP', email: 'a@x.com' }).error, undefined);
  assert.ok(schemas.createInvestor.validate({ entityType: 'company', email: 'a@x.com' }).error);
  assert.ok(schemas.createInvestor.validate({ entityType: 'company', company: 'Fund', email: 'bad' }).error);
  const inv = await Investor.create({ entityType: 'company', company: 'Fund LP', email: 'IR@Fund.com', investorType: 'venture_capital' });
  assert.equal(inv.email, 'ir@fund.com');
  assert.equal(inv.fullName, 'Fund LP');
  assert.equal(inv.status, 'prospect');
});

test('record type and entity type are independent dimensions (company lead, individual investor, ...)', async () => {
  const combos = [
    await Lead.create({ entityType: 'company', email: 'a@x.com', company: 'A Co' }),
    await Lead.create({ firstName: 'B', lastName: 'B', email: 'b@x.com', company: 'B Co' }),
    await Investor.create({ entityType: 'company', company: 'C Fund', email: 'c@x.com' }),
    await Investor.create({ firstName: 'D', lastName: 'D', email: 'd@x.com' }),
  ];
  assert.deepEqual(combos.map((d) => d.entityType), ['company', 'individual', 'company', 'individual']);
  assert.deepEqual(combos.map((d) => d.constructor.modelName), ['Lead', 'Lead', 'Investor', 'Investor']);
  // Investors never appear in lead queries (pipeline, dashboard, reports all read the Lead collection)
  assert.equal(await Lead.countDocuments({ email: 'c@x.com' }), 0);
});

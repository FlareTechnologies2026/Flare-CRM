// Foundations for the leads revamp: stage module, IST dates, placeholder emails, flags, ownership helper.
// In-memory MongoDB (only used to check the Mongo filters against the JS functions). Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');

const stages = require('../utils/leadStages');
const ist = require('../utils/istDate');
const { isPlaceholderEmail, placeholderEmailFilter, realEmailFilter } = require('../utils/placeholderEmail');
const flags = require('../utils/leadFlags');
const access = require('../utils/leadAccess');

test('stage module: order, open/closed, labels', () => {
  assert.deepEqual(stages.STAGE_VALUES, ['new', 'contacted', 'discovery_call', 'proposal_sent', 'negotiation', 'won', 'lost']);
  assert.deepEqual(stages.OPEN_STAGES, ['new', 'contacted', 'discovery_call', 'proposal_sent', 'negotiation']);
  assert.deepEqual(stages.CLOSED_STAGES, ['won', 'lost']);
  assert.equal(stages.stageLabel('proposal_sent'), 'Proposal Sent');
  assert.equal(stages.isOpen('won'), false);
});

test('normalizeStage maps legacy names and leaves the rest', () => {
  assert.equal(stages.normalizeStage('qualified'), 'contacted');
  assert.equal(stages.normalizeStage('proposal'), 'proposal_sent');
  for (const s of ['new', 'negotiation', 'won', 'lost', 'contacted']) assert.equal(stages.normalizeStage(s), s);
  assert.equal(stages.normalizeStage('toString'), 'toString');
  assert.equal(stages.isOpen('qualified'), true);
  assert.equal(stages.stageLabel('qualified'), 'Contacted');
});

test('stageQuery / stageExpr expand to legacy names', () => {
  assert.deepEqual(stages.stageQuery('contacted'), { $in: ['contacted', 'qualified'] });
  assert.deepEqual(stages.stageQuery('proposal').$in.sort(), ['proposal', 'proposal_sent']);
  assert.deepEqual(stages.stageQuery(['new', 'won']), { $in: ['new', 'won'] });
  assert.equal(stages.stageExpr('$stage').$switch.branches.length, 2);
});

test('latestStageEntry tolerates duplicates and legacy names', () => {
  const history = [
    { stage: 'qualified', changedAt: new Date('2026-10-01') },
    { stage: 'contacted', changedAt: new Date('2026-10-03') },
    { stage: 'contacted', changedAt: new Date('2026-10-03T00:00:01Z'), changedBy: 'u1' }
  ];
  assert.equal(stages.latestStageEntry(history, 'contacted').changedBy, 'u1');
  assert.equal(stages.latestStageEntry(history, 'lost'), null);
});

test('IST dates: today key straddles the UTC day', () => {
  assert.equal(ist.todayKey(new Date('2026-10-22T18:29:00Z')), '2026-10-22'); // 23:59 IST
  assert.equal(ist.todayKey(new Date('2026-10-22T18:31:00Z')), '2026-10-23'); // 00:01 IST next day
  assert.equal(ist.addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(ist.daysBetween('2026-10-20', '2026-10-23'), 3);
  assert.equal(ist.isPastKey('2026-10-22', new Date('2026-10-22T18:29:00Z')), false);
  assert.equal(ist.isPastKey('2026-10-22', new Date('2026-10-22T18:31:00Z')), true);
  assert.equal(ist.isFutureKey('2026-10-23', new Date('2026-10-22T10:00:00Z')), true);
});

test('IST dates: day range, keys, minutes of day', () => {
  const { start, end } = ist.istDayRange('2026-10-22');
  assert.equal(start.toISOString(), '2026-10-21T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-10-22T18:30:00.000Z');
  assert.equal(ist.isDateKey('2026-10-22'), true);
  assert.equal(ist.isDateKey('2026-02-30'), false);
  assert.equal(ist.isDateKey('22/10/2026'), false);
  assert.equal(ist.istMinutesOfDay(new Date('2026-10-22T03:30:00Z')), 9 * 60);
});

const PLACEHOLDERS = ['x@placeholder.example.com', 'a@example.com', 'a@EXAMPLE.org', 'a@mail.example.net', 'a@test.com', 'noemail@gmail.com',
  'no-email@acme.in', 'nomail@acme.in', 'none@acme.in', 'NA@acme.in', 'test@acme.in', 'dummy@acme.in', 'noemail.123@acme.in', 'noemail-9@acme.in'];
const REAL = ['priya@acme.agency', 'lee@corp.co.in', 'tester@acme.in', 'nancy@acme.in', 'info@example.company', 'a@notexample.com', 'a@mytest.com', 'x@contest.com'];

test('placeholder emails: JS function', () => {
  for (const e of PLACEHOLDERS) assert.equal(isPlaceholderEmail(e), true, e);
  for (const e of REAL) assert.equal(isPlaceholderEmail(e), false, e);
  assert.equal(isPlaceholderEmail('real@acme.in', ['placeholder-email']), true);
  assert.equal(isPlaceholderEmail(undefined), false);
});

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test('placeholder emails: Mongo filter agrees with the JS function', async () => {
  const col = mongoose.connection.collection('placeholderfixture');
  const docs = [...PLACEHOLDERS, ...REAL].map((email) => ({ email: email.toLowerCase(), tags: [] }));
  docs.push({ email: 'tagged@acme.in', tags: ['placeholder-email'] });
  await col.insertMany(docs);
  const hit = new Set((await col.find(placeholderEmailFilter()).toArray()).map((d) => d.email));
  const clean = new Set((await col.find(realEmailFilter()).toArray()).map((d) => d.email));
  for (const d of docs) {
    const expected = isPlaceholderEmail(d.email, d.tags);
    assert.equal(hit.has(d.email), expected, `filter: ${d.email}`);
    assert.equal(clean.has(d.email), !expected, `real filter: ${d.email}`);
  }
});

test('flags: evaluators', () => {
  const lead = { stage: 'qualified', email: 'a@example.com', tags: [] };
  assert.deepEqual(flags.evaluateFlags(lead).sort(), ['needs_category', 'needs_follow_up_date', 'needs_owner', 'needs_real_email']);
  const ok = { stage: 'won', assignedTo: 'u', category: 'cosmo_not_yet', email: 'a@acme.in', tags: [] };
  assert.deepEqual(flags.evaluateFlags({ ...ok, category: 'general_marketing' }), []);
  assert.equal(flags.flagFilter('nope'), null);
});

test('flags: Mongo filters agree with evaluators', async () => {
  const col = mongoose.connection.collection('flagfixture');
  const docs = [
    { n: 1, stage: 'new', email: 'a@acme.in', category: 'general_marketing', assignedTo: new mongoose.Types.ObjectId(), nextFollowUpDate: '2026-10-30' },
    { n: 2, stage: 'qualified', email: 'a@acme.in', category: 'general_marketing', assignedTo: new mongoose.Types.ObjectId() },
    { n: 3, stage: 'won', email: 'a@acme.in', category: 'custom_development' },
    { n: 4, stage: 'contacted', email: 'a@example.com', nextFollowUpDate: '' },
    { n: 5, stage: 'lost', email: 'a@acme.in', category: 'custom_development', assignedTo: new mongoose.Types.ObjectId() }
  ];
  await col.insertMany(docs.map((d) => ({ ...d })));
  for (const key of flags.FLAG_KEYS) {
    const got = (await col.find(flags.flagFilter(key)).toArray()).map((d) => d.n).sort();
    const want = docs.filter((d) => flags.FLAGS[key].test(d)).map((d) => d.n).sort();
    assert.deepEqual(got, want, key);
  }
});

test('leadAccess: owner / superadmin / admin rules', () => {
  const owner = { _id: 'u1', role: 'fte', permissions: ['leads.edit', 'leads.delete'] };
  const other = { _id: 'u2', role: 'fte', permissions: ['leads.edit', 'leads.delete'] };
  const admin = { _id: 'u3', role: 'admin', permissions: ['leads.edit', 'leads.delete'] };
  const sa = { _id: 'u4', role: 'superadmin' };
  const noDelete = { _id: 'u1', role: 'fte', permissions: ['leads.edit'] };
  const owned = { assignedTo: 'u1' };
  const unowned = {};

  assert.equal(access.canEditLead(owner, owned), true);
  assert.equal(access.canEditLead(other, owned), false);
  assert.equal(access.canEditLead(admin, owned), false);
  assert.equal(access.canEditLead(sa, owned), true);
  assert.equal(access.canEditLead(other, unowned), false);

  assert.equal(access.canDeleteLead(owner, owned), true);
  assert.equal(access.canDeleteLead(noDelete, owned), false);
  assert.equal(access.canDeleteLead(sa, owned), true);

  assert.equal(access.canAssignLead(other, unowned), true);
  assert.equal(access.canAssignLead(other, owned), false);
  assert.equal(access.canAssignLead(owner, owned), true);
  assert.equal(access.canAssignLead(admin, owned), false);
  assert.equal(access.canAssignLead({ _id: 'u5', role: 'fte', permissions: [] }, unowned), false);

  assert.equal(access.isAssignableUser({ isActive: true }), true);
  assert.equal(access.isAssignableUser({ isActive: false }), false);
  assert.equal(access.isAssignableUser({ isServiceAccount: true }), false);
});

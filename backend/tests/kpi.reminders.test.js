// KPI reminders and alerts (services/kpi/reminders.js) against an in-memory MongoDB with a fake sender: the 09:00-12:00
// IST window, due-soon / stale / off-track nudges sent once per reason, failed emails retried, the managers' Monday
// digest, the per-person opt-out (and its endpoint), and the secret-protected cron route. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const results = require('../services/kpi/results');
const definitions = require('../services/kpi/definitions');
const reminders = require('../services/kpi/reminders');
const KpiNotice = require('../models/KpiNotice');

const { mongoose, mkUser, clearAll, models } = fx;
const { KpiAssignment, KpiPeriodResult, User } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([KpiAssignment.init(), KpiPeriodResult.init(), KpiNotice.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

let sent = [];
let failFor = new Set();
beforeEach(async () => {
  await clearAll();
  await KpiNotice.deleteMany({});
  sent = [];
  failFor = new Set();
  reminders.deps.send = async (m) => { sent.push(m); return failFor.has(m.to) ? { success: false, error: 'nope' } : { success: true }; };
  reminders.deps.pause = async () => {};
});

const CREATED = new Date('2026-11-02T06:30:00Z');  // Mon 2 Nov, noon IST
const SAT = new Date('2026-11-28T04:00:00Z');      // Sat 28 Nov, 09:30 IST: November ends in 2.6 days
const SUN = new Date('2026-11-29T04:00:00Z');
const MON = new Date('2026-11-30T04:00:00Z');      // Mon 30 Nov, 09:30 IST

const kpi = (actor, name, over = {}) => definitions.create(actor, {
  name, description: 'Why it matters', source: 'manual', unit: 'count', direction: 'higher_is_better',
  accumulates: false, frequency: 'monthly', defaultTarget: 100, jobRole: 'social_media_manager', ...over
}, CREATED).then((r) => r.definition);

async function world() {
  const boss = await mkUser('boss@x.com', { role: 'superadmin', firstName: 'Bo' });
  const viewer = await mkUser('viewer@x.com', { permissions: ['kpis.view_all'], firstName: 'Vi' });
  const plain = await mkUser('plain@x.com', { firstName: 'Pl' });
  const ann = await mkUser('ann@x.com', { jobRole: 'social_media_manager', firstName: 'Ann' });
  const ben = await mkUser('ben@x.com', { jobRole: 'social_media_manager', firstName: 'Ben' });
  await mkUser('gone@x.com', { jobRole: 'social_media_manager', isActive: false });
  const posts = await kpi(boss, 'Posts published', { accumulates: true });
  const replies = await kpi(boss, 'Client replies');
  const a = await KpiAssignment.findOne({ owner: ben._id, definition: posts._id });
  await results.addEntry(ben, a._id, { value: 10 }, new Date('2026-11-10T06:30:00Z')); // way behind, and then left alone
  return { boss, viewer, plain, ann, ben, posts, replies };
}

test('ownerItems: due soon (manual, no value, period ends within 3 days), stale, off track; only running periods', () => {
  const now = new Date('2026-11-28T04:00:00Z');
  const row = (over) => ({
    assignmentId: 'a', state: 'open', status: 'on_track', stale: false, lastUpdatedAt: null,
    period: { key: '2026-11', end: new Date('2026-11-30T18:30:00Z') }, definition: { source: 'manual', name: 'K' }, ...over
  });
  const kinds = (rows) => reminders.ownerItems(rows, now).map((i) => i.key);
  assert.deepEqual(kinds([row({ status: 'no_data' })]), ['due:a:2026-11']);
  assert.deepEqual(kinds([row({ status: 'no_data', period: { key: 'W', end: new Date('2026-12-05T18:30:00Z') } })]), [], 'more than 3 days left');
  assert.deepEqual(kinds([row({ status: 'no_data', definition: { source: 'auto', name: 'K' } })]), [], 'automatic KPIs need no update');
  assert.deepEqual(kinds([row({ stale: true, lastUpdatedAt: new Date(5) })]), ['stale:a:2026-11:5']);
  assert.deepEqual(kinds([row({ status: 'off_track', definition: { source: 'auto', name: 'K' } })]), ['off:a:2026-11'], 'alerts cover automatic KPIs too');
  assert.deepEqual(kinds([row({ status: 'missed', state: 'closed' })]), []);
});

test('outside 09:00-12:00 IST nothing happens', async () => {
  await world();
  assert.equal((await reminders.runKpiReminders({ now: new Date('2026-11-28T02:00:00Z') })).status, 'too_early');
  assert.equal((await reminders.runKpiReminders({ now: new Date('2026-11-28T07:00:00Z') })).status, 'too_late');
  assert.equal(sent.length, 0);
});

test('owner nudges: one email per person with what is new; a reason is never repeated', async () => {
  await world();
  const out = await reminders.runKpiReminders({ now: SAT });
  assert.deepEqual([out.owners.sent, out.owners.failed], [2, 0]);
  assert.deepEqual(sent.map((m) => m.to).sort(), ['ann@x.com', 'ben@x.com'], 'not the inactive owner, not people without KPIs');

  const ann = sent.find((m) => m.to === 'ann@x.com');
  assert.match(ann.subject, /2 KPIs due soon/);
  assert.match(ann.text, /Update before the period ends/);
  assert.match(ann.text, /Posts published \(November 2026\): no value yet/);
  assert.match(ann.text, /Client replies/);
  const ben = sent.find((m) => m.to === 'ben@x.com');
  assert.match(ben.text, /Not updated for a while:\n- Posts published: last updated 10 Nov 2026/);
  assert.match(ben.text, /Off track:\n- Posts published: 10 of 100/);
  assert.match(ben.text, /Client replies \(November 2026\): no value yet/);
  assert.ok(!ben.html.includes('<script'));

  assert.equal((await reminders.runKpiReminders({ now: new Date(SAT.getTime() + 3600000) })).owners.nothingNew, 2);
  await reminders.runKpiReminders({ now: SUN });
  assert.equal(sent.length, 2, 'same reasons, no new email the next day');
});

test('a new reason is sent even after earlier ones: updating then going stale again', async () => {
  const { ben, posts } = await world();
  await reminders.runKpiReminders({ now: SAT });
  const a = await KpiAssignment.findOne({ owner: ben._id, definition: posts._id });
  await results.addEntry(ben, a._id, { value: 20 }, new Date('2026-11-18T06:30:00Z')); // backdated update: stale again on the 28th
  sent = [];
  await reminders.runKpiReminders({ now: SUN });
  assert.deepEqual(sent.map((m) => m.to), ['ben@x.com']);
  assert.match(sent[0].text, /last updated 18 Nov 2026/);
  assert.doesNotMatch(sent[0].text, /Off track/, 'the off-track alert for November was already sent');
});

test('a failed email is retried by the next run the same day, and only then counted as sent', async () => {
  await world();
  failFor = new Set(['ann@x.com']);
  const first = await reminders.runKpiReminders({ now: SAT });
  assert.deepEqual([first.owners.sent, first.owners.failed], [1, 1]);
  assert.equal((await KpiNotice.findOne({ status: 'failed' }).lean()).error, 'nope');
  failFor = new Set();
  const second = await reminders.runKpiReminders({ now: new Date(SAT.getTime() + 3600000) });
  assert.equal(second.owners.sent, 1);
  assert.deepEqual(sent.map((m) => m.to).sort(), ['ann@x.com', 'ann@x.com', 'ben@x.com']);
  assert.equal(await KpiNotice.countDocuments({ status: 'sent' }), 2);
});

test('managers get a weekly digest on Mondays only, once', async () => {
  await world();
  const sat = await reminders.runKpiReminders({ now: SAT });
  assert.equal(sat.managers.notMonday, true);
  sent = [];
  const mon = await reminders.runKpiReminders({ now: MON });
  assert.equal(mon.managers.sent, 2);
  const digests = sent.filter((m) => /Weekly KPI digest/.test(m.subject));
  assert.deepEqual(digests.map((m) => m.to).sort(), ['boss@x.com', 'viewer@x.com'], 'kpis.view_all and Super Admin, not plain users');
  assert.match(digests[0].text, /0 of 4 KPI results across 2 people are on target/);
  assert.match(digests[0].text, /- Ben ben: 1 off track, 1 awaiting update/);
  assert.match(digests[0].text, /- Ann ann: 2 awaiting update/);
  const again = await reminders.runKpiReminders({ now: new Date(MON.getTime() + 3600000) });
  assert.equal(again.managers.alreadySent, 2);
  assert.equal(sent.filter((m) => /Weekly KPI digest/.test(m.subject)).length, 2);
});

test('people who turned reminders off get no nudge and no digest; the others are told how to turn them off', async () => {
  const { boss, ann } = await world();
  await User.updateMany({ _id: { $in: [boss._id, ann._id] } }, { kpiReminderEmails: false });
  const sat = await reminders.runKpiReminders({ now: SAT });
  assert.deepEqual([sat.owners.sent, sat.owners.optedOut], [1, 1]);
  assert.deepEqual(sent.map((m) => m.to), ['ben@x.com']);
  assert.match(sent[0].text, /You can turn these emails off on your Profile page: .*\/profile/);
  assert.match(sent[0].html, /Profile page<\/a>/);
  sent = [];
  const mon = await reminders.runKpiReminders({ now: MON });
  assert.deepEqual([mon.managers.sent, mon.managers.optedOut], [1, 1]);
  assert.deepEqual(sent.filter((m) => /Weekly KPI digest/.test(m.subject)).map((m) => m.to), ['viewer@x.com']);
  assert.equal(await KpiNotice.countDocuments({ user: ann._id }), 0, 'nothing is claimed for someone who opted out');
});

test('HTTP: PUT /api/auth/preferences changes only the caller\'s own reminder setting', async () => {
  const { ann } = await world();
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../routes/auth'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/api/auth/preferences`;
  const put = (body, user = ann) => fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` } : {}) }, body: JSON.stringify(body) });
  try {
    assert.equal((await put({ kpiReminderEmails: false }, null)).status, 401);
    assert.equal((await put({})).status, 400);
    assert.equal((await put({ kpiReminderEmails: 'sometimes' })).status, 400);
    const res = await put({ kpiReminderEmails: false, role: 'superadmin', email: 'x@y.com' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).data.kpiReminderEmails, false);
    const after = await User.findById(ann._id).lean();
    assert.equal(after.kpiReminderEmails, false);
    assert.equal(after.role, ann.role, 'other fields are stripped');
    assert.equal(after.email, 'ann@x.com');
    assert.equal((await put({ kpiReminderEmails: true })).status, 200);
    assert.equal((await User.findById(ann._id).lean()).kpiReminderEmails, true);
  } finally { srv.close(); }
});

test('HTTP: the cron route needs the secret', async () => {
  const express = require('express');
  const app = express();
  app.use('/api/cron', require('../routes/cron'));
  const srv = http.createServer(app).listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/api/cron/kpi-reminders`;
  const previous = process.env.CRON_SECRET;
  try {
    process.env.CRON_SECRET = 'short';
    assert.equal((await fetch(url, { headers: { authorization: 'Bearer short' } })).status, 503);
    process.env.CRON_SECRET = 's'.repeat(32);
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const ok = await fetch(url, { headers: { authorization: `Bearer ${'s'.repeat(32)}` } });
    assert.equal(ok.status, 200);
    assert.ok(['too_early', 'too_late', 'ran'].includes((await ok.json()).status));
  } finally {
    srv.close();
    if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous;
  }
  await User.deleteMany({});
});

// The six automatic KPI metrics against an in-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { CATALOGUE, validateParams, publicCatalogue } = require('../services/kpi/metrics');
const { calculateDeadlineHealth } = require('../utils/deadlineHealth');

const { mongoose, mkUser, mkProject, mkCard, mkLead, mkInvestor, mkCompletion, clearAll, OCT, models } = fx;
const { Card, CardCompletion, Project } = models;

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(clearAll);

const inOct = (day, hour = 10) => new Date(Date.UTC(2026, 9, day, hour));
const run = (key, ownerIds, over = {}) => CATALOGUE[key].compute({ ownerIds: ownerIds.map((o) => o._id || o), start: OCT.start, end: OCT.end, asOf: new Date('2026-10-20T00:00:00Z'), params: {}, ...over });

test('cards_completed: counts only each owner\'s completions inside [start, end), with full credit for every assignee', async () => {
  const a = await mkUser('a@x.com');
  const b = await mkUser('b@x.com');
  await mkCompletion([a], inOct(5));
  await mkCompletion([a, b], inOct(6));                          // shared card: both get it
  await mkCompletion([b], inOct(7));
  await mkCompletion([a], new Date(OCT.start.getTime() - 1));    // one millisecond before the period
  await mkCompletion([a], OCT.end);                              // exactly at the (exclusive) end
  await mkCompletion([a], new Date(OCT.start.getTime()));        // exactly at the (inclusive) start
  const out = await run('cards_completed', [a, b]);
  assert.equal(out.get(String(a._id)).value, 3);
  assert.equal(out.get(String(b._id)).value, 2);
});

test('cards_completed: completions survive the card being deleted', async () => {
  const a = await mkUser('a@x.com');
  const p = await mkProject();
  const card = await mkCard(p, [a], { status: 'done', doneAt: inOct(8) });
  await CardCompletion.record(card, card.doneAt);
  assert.equal((await run('cards_completed', [a])).get(String(a._id)).value, 1);
  await Card.deleteOne({ _id: card._id }); // what jobs/expireDoneCards does after 10 days
  assert.equal((await run('cards_completed', [a])).get(String(a._id)).value, 1);
});

test('batching: one call returns a value for every owner, including owners with no activity', async () => {
  const [a, b, c] = await Promise.all([mkUser('a@x.com'), mkUser('b@x.com'), mkUser('c@x.com')]);
  await mkCompletion([a], inOct(5));
  const out = await run('cards_completed', [a, b, c]);
  assert.equal(out.size, 3);
  assert.deepEqual([...out.values()].map((v) => v.value), [1, 0, 0]);
});

test('cards_on_time_rate: excludes cards without a deadline, shows the counts, and is null when there is nothing to rate', async () => {
  const a = await mkUser('a@x.com');
  const idle = await mkUser('idle@x.com');
  const noDeadlineOnly = await mkUser('nd@x.com');
  await mkCompletion([a], inOct(10, 10), inOct(10, 12));   // on time
  await mkCompletion([a], inOct(11, 10), inOct(11, 9));    // late
  await mkCompletion([a], inOct(12, 10), inOct(12, 10));   // exactly on the deadline counts as on time
  await mkCompletion([a], inOct(13, 10), inOct(14, 10));   // on time
  await mkCompletion([a], inOct(14, 10), null);            // no deadline: excluded
  await mkCompletion([noDeadlineOnly], inOct(14, 10), null);
  const out = await run('cards_on_time_rate', [a, idle, noDeadlineOnly]);
  const r = out.get(String(a._id));
  assert.equal(r.value, 75);
  assert.deepEqual(r.detail, { onTime: 3, withDeadline: 4, withoutDeadline: 1 });
  assert.equal(out.get(String(idle._id)).value, null);
  assert.equal(out.get(String(noDeadlineOnly._id)).value, null);
  assert.deepEqual(out.get(String(noDeadlineOnly._id)).detail, { onTime: 0, withDeadline: 0, withoutDeadline: 1 });
});

test('cards_overdue_open: ignores done cards, future deadlines and inactive projects; counts every assignee', async () => {
  const a = await mkUser('a@x.com');
  const b = await mkUser('b@x.com');
  const live = await mkProject();
  const archived = await mkProject({ isActive: false });
  const asOf = new Date('2026-10-20T00:00:00Z');
  await mkCard(live, [a], { status: 'in_progress', deadline: new Date('2026-10-10T00:00:00Z') }); // overdue
  await mkCard(live, [a, b], { status: 'todo', deadline: new Date('2026-10-19T00:00:00Z') });     // overdue, shared
  await mkCard(live, [a], { status: 'done', doneAt: new Date('2026-10-15'), deadline: new Date('2026-10-10T00:00:00Z') }); // done: ignored
  await mkCard(live, [a], { status: 'todo', deadline: new Date('2026-10-25T00:00:00Z') });        // not due yet
  await mkCard(live, [a], { status: 'todo' });                                                     // no deadline
  await mkCard(archived, [a], { status: 'todo', deadline: new Date('2026-10-01T00:00:00Z') });    // inactive project
  const out = await run('cards_overdue_open', [a, b], { asOf });
  assert.equal(out.get(String(a._id)).value, 2);
  assert.equal(out.get(String(b._id)).value, 1);
  // a deadline after the period end is never overdue for that period, however late we look
  const early = await run('cards_overdue_open', [a], { asOf: new Date('2027-01-01'), end: new Date('2026-10-12T00:00:00Z') });
  assert.equal(early.get(String(a._id)).value, 1); // only the 10 Oct one was overdue by the cut-off
});

test('projects_completed_as_pm: uses actualEndDate inside the period, for the project manager only', async () => {
  const pm = await mkUser('pm@x.com');
  const other = await mkUser('other@x.com');
  await mkProject({ projectManager: pm._id, status: 'completed', actualEndDate: inOct(12) });
  await mkProject({ projectManager: pm._id, status: 'completed', actualEndDate: inOct(30) });
  await mkProject({ projectManager: pm._id, status: 'completed', actualEndDate: new Date('2026-09-15') });  // another month
  await mkProject({ projectManager: pm._id, status: 'completed' });                                          // never got an end date
  await mkProject({ projectManager: pm._id, status: 'in_progress', actualEndDate: inOct(12) });              // not completed
  await mkProject({ projectManager: pm._id, status: 'completed', actualEndDate: inOct(12), isActive: false });
  await mkProject({ projectManager: other._id, status: 'completed', actualEndDate: inOct(12) });
  const out = await run('projects_completed_as_pm', [pm, other]);
  assert.equal(out.get(String(pm._id)).value, 2);
  assert.equal(out.get(String(other._id)).value, 1);
});

test('pm_projects_avg_health: equals calculateDeadlineHealth for the fixture; null with no active projects', async () => {
  const pm = await mkUser('pm@x.com');
  const none = await mkUser('none@x.com');
  const asOf = new Date('2026-10-20T00:00:00Z');
  const p1 = await mkProject({ projectManager: pm._id });
  const p2 = await mkProject({ projectManager: pm._id, status: 'review' });
  await mkProject({ projectManager: pm._id, status: 'completed' });     // not active: ignored
  await mkProject({ projectManager: pm._id, isActive: false });          // archived: ignored
  const c1 = await mkCard(p1, [pm], { status: 'todo', deadline: new Date('2026-10-18T00:00:00Z') });    // 2 days late
  const c2 = await mkCard(p1, [pm], { status: 'in_progress', deadline: new Date('2026-10-19T12:00:00Z') });
  await mkCard(p1, [pm], { status: 'done', doneAt: new Date('2026-10-01'), deadline: new Date('2026-09-01') }); // done: no penalty
  const expected1 = calculateDeadlineHealth([c1, c2, { status: 'done', deadline: new Date('2026-09-01') }], asOf);
  const expected2 = calculateDeadlineHealth([], asOf); // 100
  const out = await run('pm_projects_avg_health', [pm, none], { asOf });
  assert.equal(out.get(String(pm._id)).value, Math.round(((expected1 + expected2) / 2) * 10) / 10);
  assert.equal(out.get(String(pm._id)).detail.projects, 2);
  assert.equal(out.get(String(none._id)).value, null);
  void p2;
});

test('leads_created: never counts Investors, respects the period, filters by source, and is the same for every owner', async () => {
  const a = await mkUser('a@x.com');
  const b = await mkUser('b@x.com');
  await mkLead({ source: 'advertisement', createdAt: inOct(3) });
  await mkLead({ source: 'advertisement', createdAt: inOct(4) });
  await mkLead({ source: 'website', createdAt: inOct(5) });
  await mkLead({ source: 'advertisement', createdAt: new Date('2026-09-10') });   // another period
  await mkInvestor({ createdAt: inOct(6) });                                       // investors are a separate collection
  const all = await run('leads_created', [a, b]);
  assert.equal(all.get(String(a._id)).value, 3);
  assert.equal(all.get(String(b._id)).value, 3);
  const ads = await run('leads_created', [a, b], { params: { source: 'advertisement' } });
  assert.equal(ads.get(String(a._id)).value, 2);
  assert.equal(ads.get(String(b._id)).value, 2);
  assert.equal(CATALOGUE.leads_created.teamOutcome, true);
});

test('source records: the rows behind each metric (capped, cards carry project and on-time)', async () => {
  const a = await mkUser('a@x.com');
  const p = await mkProject({ name: 'Acme site' });
  const card = await mkCard(p, [a], { status: 'done', doneAt: inOct(9), deadline: inOct(10), title: 'Homepage banner' });
  await CardCompletion.record(card, card.doneAt);
  const rows = await CATALOGUE.cards_completed.sourceRecords({ ownerId: a._id, start: OCT.start, end: OCT.end });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Homepage banner');
  assert.equal(rows[0].project, 'Acme site');
  assert.equal(rows[0].onTime, true);
  await mkLead({ source: 'referral', createdAt: inOct(3) });
  const leads = await CATALOGUE.leads_created.sourceRecords({ start: OCT.start, end: OCT.end, params: {} });
  assert.deepEqual(leads, [{ source: 'referral', count: 1 }]);
});

test('param validation: unknown metric, unknown or bad params are refused with readable 400s; the catalogue has no functions', () => {
  assert.throws(() => validateParams('nope', {}), (e) => e.statusCode === 400 && /Choose a metric/.test(e.message));
  assert.throws(() => validateParams('leads_created', { source: 'telepathy' }), /not a valid source/);
  assert.throws(() => validateParams('cards_completed', { source: 'website' }), /no "source" option/);
  assert.deepEqual(validateParams('leads_created', { source: 'website' }), { source: 'website' });
  assert.deepEqual(validateParams('leads_created', {}), {});
  assert.deepEqual(validateParams('leads_created', { source: '' }), {});
  const cat = publicCatalogue();
  assert.equal(cat.length, 6);
  assert.ok(cat.every((m) => typeof m.compute === 'undefined' && m.description && m.unit && m.direction));
  assert.ok(JSON.parse(JSON.stringify(cat)).find((m) => m.key === 'leads_created').params.source.values.includes('advertisement'));
});

test('CardCompletion.record is idempotent and keeps what was first written', async () => {
  const a = await mkUser('a@x.com');
  const p = await mkProject();
  const card = await mkCard(p, [a], { status: 'done', doneAt: inOct(9), deadline: inOct(10) });
  await CardCompletion.record(card, inOct(9));
  await CardCompletion.record(card, inOct(20)); // a repeat must not overwrite or duplicate
  const rows = await CardCompletion.find({ card: card._id });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].doneAt.getTime(), inOct(9).getTime());
  assert.equal(rows[0].onTime, true);
  const noDeadline = await mkCard(p, [a], { status: 'done', doneAt: inOct(9) });
  await CardCompletion.record(noDeadline, inOct(9));
  assert.equal((await CardCompletion.findOne({ card: noDeadline._id })).onTime, null);
});

void Project;

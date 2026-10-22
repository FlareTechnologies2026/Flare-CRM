// Lead pipeline metrics, the figures shared with the dashboard and reports, and broadcast exclusion.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll } = fx;
const Lead = require('../models/Lead');
const Settings = require('../models/Settings');
const { leadMetrics } = require('../services/leadMetrics');
const recipients = require('../services/broadcastRecipients');
const broadcasts = require('../services/broadcasts');
const { todayKey, addDays } = require('../utils/istDate');

let mongod;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/reports', require('../routes/reports'));
  app.use('/api/dashboard', require('../routes/dashboard'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await clearAll(); await Settings.deleteMany({}); });

const api = async (method, url, user) => {
  const res = await fetch(base + url, { method, headers: { authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` } });
  return { status: res.status, body: await res.json() };
};
const setDates = (lead, fields) => Lead.collection.updateOne({ _id: lead._id }, { $set: fields });
const at = (iso) => new Date(iso);
const proposal = (amount, currency = 'INR') => ({ amount, currency, date: '2026-10-01' });
const email = (() => { let n = 0; return () => `lead${++n}@acme.in`; })();
const lead = (over = {}) => mkLead({ email: email(), ...over });

test('leads by stage: current counts for all seven stages, legacy names folded in, deleted leads left out', async () => {
  for (const stage of ['new', 'new', 'qualified', 'proposal', 'negotiation', 'won', 'lost']) {
    const l = await lead();
    await Lead.collection.updateOne({ _id: l._id }, { $set: { stage } });
  }
  await lead({ isActive: false });
  const m = await leadMetrics({});
  assert.deepEqual(m.stages.map((s) => [s.stage, s.count]), [
    ['new', 2], ['contacted', 1], ['discovery_call', 0], ['proposal_sent', 1], ['negotiation', 1], ['won', 1], ['lost', 1]
  ]);
});

test('leads by owner: open leads split by stage, with an Unassigned row', async () => {
  const ann = await mkUser('ann@x.com', { firstName: 'Ann', lastName: 'One' });
  const bob = await mkUser('bob@x.com', { firstName: 'Bob', lastName: 'Two' });
  await lead({ assignedTo: ann._id, stage: 'new' });
  await lead({ assignedTo: ann._id, stage: 'negotiation' });
  await lead({ assignedTo: bob._id, stage: 'new' });
  await lead({ stage: 'new' });
  await lead({ assignedTo: ann._id, stage: 'won' }); // closed: not in the owner view
  const m = await leadMetrics({});
  const byName = Object.fromEntries(m.owners.map((o) => [o.owner ? o.owner.name : 'Unassigned', o]));
  assert.deepEqual([byName['Ann One'].total, byName['Ann One'].byStage.new, byName['Ann One'].byStage.negotiation], [2, 1, 1]);
  assert.equal(byName['Bob Two'].total, 1);
  assert.equal(byName.Unassigned.total, 1);
  assert.equal(m.owners.at(-1).owner, null); // Unassigned is listed last
});

test('proposals pending and pipeline value in rupees, mixed currencies, with the live rate', async () => {
  await Settings.create({ key: 'exchange_rate', value: 100, category: 'general' });
  await lead({ stage: 'proposal_sent', proposal: proposal(50000) });
  await lead({ stage: 'negotiation', proposal: proposal(1000, 'USD') });
  await lead({ stage: 'negotiation' }); // no amount yet
  await lead({ stage: 'new', proposal: proposal(999999) }); // not pending: stage decides
  await lead({ stage: 'won', proposal: proposal(999999) });
  const m = await leadMetrics({});
  assert.equal(m.proposalsPending.count, 3);
  assert.equal(m.proposalsPending.leads.length, 3);
  assert.deepEqual(m.pipelineValue, { count: 3, totalInr: 150000, byCurrency: { INR: 50000, USD: 1000 }, rate: 100, missingAmount: 1 });
});

test('overdue follow-ups: open leads only, grouped by owner, with days overdue', async () => {
  const ann = await mkUser('ann@x.com', { firstName: 'Ann', lastName: 'One' });
  const today = todayKey();
  await lead({ assignedTo: ann._id, nextFollowUpDate: addDays(today, -5) });
  await lead({ assignedTo: ann._id, nextFollowUpDate: addDays(today, -1) });
  await lead({ nextFollowUpDate: addDays(today, -2) });
  await lead({ assignedTo: ann._id, nextFollowUpDate: today }); // due today is not overdue
  await lead({ assignedTo: ann._id, stage: 'lost', nextFollowUpDate: addDays(today, -9) });
  const m = await leadMetrics({});
  assert.equal(m.overdueFollowUps.count, 3);
  const annGroup = m.overdueFollowUps.byOwner.find((g) => g.owner && g.owner.name === 'Ann One');
  assert.deepEqual(annGroup.leads.map((l) => l.daysOverdue), [5, 1]); // oldest first
  assert.ok(m.overdueFollowUps.byOwner.find((g) => g.owner === null));
});

test('conversion rate is Won / (Won + Lost) for leads closed in the period, null when none', async () => {
  assert.equal((await leadMetrics({})).conversion.rate, null);
  const won = await lead({ stage: 'won' });
  await setDates(won, { wonDate: at('2026-10-10T05:00:00Z') });
  const lost = await lead({ stage: 'lost', lostAt: at('2026-10-12T05:00:00Z') });
  const lostLegacy = await lead({ stage: 'lost' }); // no lostAt: latest 'lost' history entry
  await setDates(lostLegacy, { stageHistory: [{ stage: 'lost', changedAt: at('2026-09-02T05:00:00Z') }, { stage: 'lost', changedAt: at('2026-10-15T05:00:00Z') }] });
  const lostOld = await lead({ stage: 'lost' }); // no history either: falls back to the last update
  await setDates(lostOld, { stageHistory: [], updatedAt: at('2026-08-01T05:00:00Z') });
  const wonOld = await lead({ stage: 'won' });
  await setDates(wonOld, { wonDate: at('2026-08-05T05:00:00Z') });
  void lost;

  const all = (await leadMetrics({})).conversion;
  assert.deepEqual([all.won, all.lost, all.rate], [2, 3, 40]);
  const oct = (await leadMetrics({ from: '2026-10-01', to: '2026-10-31' })).conversion;
  assert.deepEqual([oct.won, oct.lost, oct.rate], [1, 2, 33.33]);
  const aug = (await leadMetrics({ from: '2026-08-01', to: '2026-08-31' })).conversion;
  assert.deepEqual([aug.won, aug.lost, aug.rate], [1, 1, 50]);
  const day = (await leadMetrics({ from: '2026-10-10', to: '2026-10-10' })).conversion; // IST day boundaries
  assert.deepEqual([day.won, day.lost], [1, 0]);
  assert.equal((await leadMetrics({ from: '2026-01-01', to: '2026-01-31' })).conversion.rate, null);
});

test('average days to close covers Won leads in the period and reports how many deals', async () => {
  assert.deepEqual((await leadMetrics({})).avgDaysToClose, { n: 0, days: null });
  const a = await lead({ stage: 'won' });
  await setDates(a, { createdAt: at('2026-09-01T00:00:00Z'), wonDate: at('2026-09-11T00:00:00Z') }); // 10 days
  const b = await lead({ stage: 'won' });
  await setDates(b, { createdAt: at('2026-09-01T00:00:00Z'), wonDate: at('2026-09-21T00:00:00Z') }); // 20 days
  const lost = await lead({ stage: 'lost', lostAt: at('2026-09-05T00:00:00Z') });
  void lost;
  assert.deepEqual((await leadMetrics({})).avgDaysToClose, { n: 2, days: 15 });
  assert.deepEqual((await leadMetrics({ from: '2026-09-15', to: '2026-09-30' })).avgDaysToClose, { n: 1, days: 20 });
});

test('owner and category filters apply to every metric; dates only to the closed figures', async () => {
  const ann = await mkUser('ann@x.com', { firstName: 'Ann', lastName: 'One' });
  await lead({ assignedTo: ann._id, category: 'cosmo', stage: 'proposal_sent', proposal: proposal(10000), nextFollowUpDate: '2020-01-01' });
  await lead({ category: 'general_marketing', stage: 'proposal_sent', proposal: proposal(20000), nextFollowUpDate: '2020-01-01' });
  await lead({ category: undefined, stage: 'new' });
  const w = await lead({ assignedTo: ann._id, category: 'cosmo', stage: 'won' });
  await setDates(w, { wonDate: at('2026-10-10T05:00:00Z') });

  const mine = await leadMetrics({ owner: String(ann._id) });
  assert.equal(mine.pipelineValue.totalInr, 10000);
  assert.equal(mine.overdueFollowUps.count, 1);
  assert.equal(mine.stages.find((s) => s.stage === 'won').count, 1);

  const unassigned = await leadMetrics({ owner: 'unassigned' });
  assert.equal(unassigned.pipelineValue.totalInr, 20000);

  const cosmo = await leadMetrics({ category: 'cosmo' });
  assert.equal(cosmo.proposalsPending.count, 1);
  const uncategorised = await leadMetrics({ category: 'uncategorised' });
  assert.equal(uncategorised.stages.find((s) => s.stage === 'new').count, 1);

  // the date range leaves open-pipeline figures alone
  const ranged = await leadMetrics({ from: '2030-01-01', to: '2030-01-31' });
  assert.equal(ranged.pipelineValue.totalInr, 30000);
  assert.equal(ranged.stages.find((s) => s.stage === 'won').count, 1);
  assert.equal(ranged.conversion.won, 0);
});

test('endpoint: needs reports.view and leads.view, validates its filters', async () => {
  const both = await mkUser('both@x.com', { permissions: ['reports.view', 'leads.view'] });
  const onlyReports = await mkUser('r@x.com', { permissions: ['reports.view'] });
  const onlyLeads = await mkUser('l@x.com', { permissions: ['leads.view'] });
  assert.equal((await api('GET', '/reports/lead-metrics', onlyReports)).status, 403);
  assert.equal((await api('GET', '/reports/lead-metrics', onlyLeads)).status, 403);
  const ok = await api('GET', '/reports/lead-metrics', both);
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.body.data).sort(), ['avgDaysToClose', 'conversion', 'filters', 'generatedAt', 'overdueFollowUps', 'owners', 'pipelineValue', 'proposalsPending', 'stages']);
  for (const q of ['from=yesterday', 'owner=nobody', 'category=bogus', 'from=2026-10-31&to=2026-10-01']) {
    assert.equal((await api('GET', `/reports/lead-metrics?${q}`, both)).status, 400, q);
  }
  assert.equal((await api('GET', '/reports/lead-metrics?category=uncategorised&owner=unassigned&from=2026-10-01&to=2026-10-31', both)).status, 200);
});

test('the dashboard and reports use the same definitions', async () => {
  await Settings.create({ key: 'exchange_rate', value: 100, category: 'general' });
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  await lead({ stage: 'negotiation', proposal: proposal(1000, 'USD') });
  const w = await lead({ stage: 'won' });
  await setDates(w, { wonDate: at('2026-10-10T05:00:00Z'), createdAt: at('2026-10-01T05:00:00Z') });
  await lead({ stage: 'lost', lostAt: at('2026-10-11T05:00:00Z') });
  await lead({ stage: 'lost', lostAt: at('2026-10-12T05:00:00Z') });
  const legacy = await lead();
  await Lead.collection.updateOne({ _id: legacy._id }, { $set: { stage: 'qualified' } });

  const metrics = await leadMetrics({});
  const pipeline = (await api('GET', '/dashboard/pipeline', boss)).body.data;
  assert.deepEqual(pipeline.pipeline.map((p) => p.stage), ['new', 'contacted', 'discovery_call', 'proposal_sent', 'negotiation', 'won', 'lost']);
  assert.equal(pipeline.pipeline.find((p) => p.stage === 'negotiation').totalBudget, 100000);
  assert.equal(pipeline.pipeline.find((p) => p.stage === 'contacted').count, 1); // legacy 'qualified' folded in
  assert.equal(pipeline.conversionRate, metrics.conversion.rate);

  const acquisition = (await api('GET', '/reports/client-acquisition', boss)).body.data;
  assert.equal(acquisition.conversionRate, metrics.conversion.rate);
  assert.equal(acquisition.avgConversionDays, 9);
  const sales = (await api('GET', '/reports/sales-pipeline', boss)).body.data;
  assert.equal(sales.byStage.find((s) => s._id === 'negotiation').totalValue, 100000);
});

// ---- broadcasts ---------------------------------------------------------------------------------

const seedAudience = async () => {
  const ids = {};
  ids.real = (await lead({ email: 'real@acme.in', category: 'cosmo' }))._id;
  ids.lost = (await lead({ email: 'lost@acme.in', category: 'cosmo', stage: 'lost' }))._id;
  ids.won = (await lead({ email: 'won@acme.in', category: 'cosmo', stage: 'won' }))._id;
  ids.placeholder = (await lead({ email: 'noemail@acme.in', category: 'cosmo' }))._id;
  ids.example = (await lead({ email: 'x@example.com', category: 'cosmo' }))._id;
  ids.tagged = (await lead({ email: 'tagged@acme.in', category: 'cosmo', tags: ['placeholder-email'] }))._id;
  return ids;
};

test('broadcasts: Won and placeholder leads are excluded everywhere; Lost stays eligible', async () => {
  const ids = await seedAudience();

  // explicitly selected leads
  const picked = await recipients.resolveSelection({ leadIds: Object.values(ids).map(String) });
  assert.deepEqual(picked.recipients.map((r) => r.email).sort(), ['lost@acme.in', 'real@acme.in']);
  assert.deepEqual(picked.excluded.map((e) => e.reason).sort(), ['Won lead (already a client)', 'placeholder email', 'placeholder email', 'placeholder email']);

  // "select all" in a category, and the All view
  const all = await recipients.matchingRecipients({ kind: 'lead', category: 'cosmo' });
  assert.deepEqual(all.items.map((i) => i.email).sort(), ['lost@acme.in', 'real@acme.in']);
  assert.equal((await recipients.matchingRecipients({ kind: 'lead', category: 'all' })).items.length, 2);

  // the picker list, with the skipped counts
  const page = await recipients.searchRecipients({ kind: 'lead', category: 'cosmo' });
  assert.deepEqual(page.items.map((i) => i.email).sort(), ['lost@acme.in', 'real@acme.in']);
  assert.deepEqual(page.skipped, { won: 1, placeholderEmail: 3 });
  assert.equal(page.categoryCounts.cosmo, 2);

  // a typed address borrows a first name only from an eligible lead
  const manual = await recipients.resolveSelection({ manualEmails: ['won@acme.in', 'real@acme.in'] });
  assert.equal(manual.existingManual.includes('real@acme.in'), true);
  assert.equal(manual.existingManual.includes('won@acme.in'), false);

  // the legacy all-leads audience
  const audience = await broadcasts.resolveAudience();
  assert.deepEqual(audience.recipients.map((r) => r.email).sort(), ['lost@acme.in', 'real@acme.in']);
  assert.equal(await broadcasts.audienceEstimate(), 2);
});

test('broadcast category counts include Cosmo and can never be NaN', async () => {
  await lead({ email: 'a@acme.in', category: 'cosmo' });
  await lead({ email: 'b@acme.in', category: 'custom_development' });
  await lead({ email: 'c@acme.in', category: undefined });
  await Lead.collection.insertOne({ firstName: 'Old', lastName: 'Cat', email: 'd@acme.in', company: 'c', isActive: true, category: 'retired_category', stage: 'new' });
  const { categoryCounts } = await recipients.searchRecipients({ kind: 'lead' });
  assert.deepEqual(categoryCounts, { all: 4, custom_development: 1, general_marketing: 0, cosmo: 1, uncategorized: 2 });
  Object.values(categoryCounts).forEach((n) => assert.ok(Number.isInteger(n)));
});

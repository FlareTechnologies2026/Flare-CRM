// Client KPIs: KPIs agreed for a client rather than owned by an employee (ideas from Operately's KPIs with ownership and
// Metabase's customer-facing analytics). Periods (IST), statuses and explanations come from the employee KPI engine
// (services/kpi/periods.js and status.js), so "on track" means the same thing everywhere.
//
// Automatic client KPIs are calculated from the client's boards, in the CRM and in Trello (CATALOGUE); manual ones (e.g. a satisfaction score)
// are entered by the client's account manager or someone with clients.edit. Monthly or quarterly. Open automatic results
// are calculated live; the daily KPI job closes finished periods (closeDuePeriods), freezing value, status and target.
// Read: clients.view. Create / edit / archive: clients.edit. Every change is audit-logged on the client.
const ClientKpi = require('../models/ClientKpi');
const ClientKpiResult = require('../models/ClientKpiResult');
const Client = require('../models/Client');
const Board = require('../models/Board');
const Card = require('../models/Card');
const CardCompletion = require('../models/CardCompletion');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { AppError } = require('../middleware/errorHandler');
const { getPeriod, shiftPeriod, listPeriods } = require('./kpi/periods');
const { evaluate, LATE_ENTRY_GRACE_DAYS } = require('./kpi/status');
const { openTrelloCards } = require('./trello/openCards');

const DAY_MS = 24 * 60 * 60 * 1000;
const key = (id) => String(id);
const round1 = (n) => Math.round(n * 10) / 10;
const hasPerm = (u, p) => Boolean(u && (u.role === 'superadmin' || (u.permissions || []).includes(p)));
const canManage = (viewer) => hasPerm(viewer, 'clients.edit');
const canEnter = (viewer, client) => canManage(viewer) || Boolean(client && client.accountManager && key(client.accountManager) === key(viewer._id));
const clientName = (c) => (c ? c.displayName || c.companyName : 'Deleted client');

const CATALOGUE = {
  tasks_completed: {
    label: 'Tasks completed', unit: 'count', direction: 'higher_is_better', accumulates: true,
    description: "Cards completed on the client's boards in the period, linked Trello boards included."
  },
  on_time_rate: {
    label: 'On-time delivery', unit: 'percent', direction: 'higher_is_better', accumulates: false,
    description: "Of the cards completed on the client's boards (linked Trello boards included) in the period that had a due date, the share completed by it.",
    noDataNote: 'No card with a due date was completed in this period yet.'
  },
  overdue_open: {
    label: 'Open tasks past due', unit: 'count', direction: 'lower_is_better', accumulates: false, pointInTime: true,
    description: "Cards on the client's active boards (linked Trello boards included) that are not complete and past their due date. A snapshot, frozen when the period closes."
  }
};
const publicCatalogue = () => Object.entries(CATALOGUE).map(([k, m]) => ({ key: k, label: m.label, description: m.description, unit: m.unit, direction: m.direction, accumulates: m.accumulates }));

// ---------------------------------------------------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------------------------------------------------
async function computeAuto(metricKey, clientId, start, end, asOf) {
  const until = new Date(Math.min(end.getTime(), asOf.getTime()));
  if (metricKey === 'overdue_open') {
    const boards = await Board.find({ client: clientId, archivedAt: null }).distinct('_id');
    const [crm, trello] = await Promise.all([
      Card.countDocuments({ board: { $in: boards }, doneAt: null, archivedAt: null, deadline: { $ne: null, $lt: until } }),
      openTrelloCards({ client: clientId, due: { $ne: null, $lt: until } })
    ]);
    return crm + trello.length;
  }
  // CRM rows are found by the client's boards; Trello rows carry the client they were completed for
  const boards = await Board.find({ client: clientId }).distinct('_id');
  const mine = { $or: [{ board: { $in: boards } }, { client: clientId }], doneAt: { $gte: start, $lt: until } };
  if (metricKey === 'tasks_completed') return CardCompletion.countDocuments(mine);
  if (metricKey === 'on_time_rate') {
    const rows = await CardCompletion.find({ ...mine, onTime: { $ne: null } }).select('onTime').lean();
    return rows.length ? round1((rows.filter((r) => r.onTime).length / rows.length) * 100) : null;
  }
  throw new Error(`Unknown client metric: ${metricKey}`);
}

function seed(kpi, period) {
  return {
    clientKpi: kpi._id, client: kpi.client, frequency: kpi.frequency, periodStart: period.start, periodEnd: period.end,
    effectiveStart: new Date(Math.max(period.start.getTime(), new Date(kpi.createdAt).getTime())),
    target: kpi.target == null ? null : kpi.target, tolerancePct: kpi.tolerancePct, state: 'open', entries: []
  };
}

// The result row for `kpi` in the period containing `instant` (created when missing; idempotent)
async function ensureResult(kpi, instant) {
  const period = getPeriod(kpi.frequency, instant);
  try {
    return await ClientKpiResult.findOneAndUpdate({ clientKpi: kpi._id, periodStart: period.start }, { $setOnInsert: seed(kpi, period) }, { upsert: true, new: true, lean: true });
  } catch (err) {
    if (err && err.code === 11000) return ClientKpiResult.findOne({ clientKpi: kpi._id, periodStart: period.start }).lean();
    throw err;
  }
}

async function resolve(kpi, r, now) {
  let actual = r.actual;
  let unavailable = false;
  if (kpi.source === 'auto' && r.state === 'open') {
    try { actual = await computeAuto(kpi.metricKey, kpi.client, r.periodStart, r.periodEnd, now); } catch (err) {
      console.error(`[client-kpis] "${kpi.metricKey}" failed:`, err && err.message);
      unavailable = true;
      actual = null;
    }
  }
  const metric = kpi.source === 'auto' ? CATALOGUE[kpi.metricKey] : null;
  const ev = unavailable
    ? { status: 'unavailable', explanation: "Couldn't be calculated just now. It will be retried automatically.", progressPct: null, expected: null, stale: false }
    : evaluate({
      actual, target: r.target, direction: kpi.direction, tolerancePct: r.tolerancePct, accumulates: kpi.accumulates, state: r.state,
      effectiveStart: r.effectiveStart, periodEnd: r.periodEnd, now, unit: kpi.unit, source: kpi.source, lastUpdatedAt: r.lastUpdatedAt,
      frequency: kpi.frequency, noDataNote: metric && metric.noDataNote
    });
  const closed = r.state === 'closed' && r.status;
  const p = getPeriod(kpi.frequency, r.periodStart);
  return {
    id: key(r._id),
    period: { start: r.periodStart, end: r.periodEnd, key: p.key, label: p.label, partial: new Date(r.effectiveStart) > new Date(r.periodStart) },
    state: r.state, target: r.target == null ? null : r.target, actual: actual == null ? null : actual,
    status: closed ? r.status : ev.status, explanation: closed && r.explanation ? r.explanation : ev.explanation,
    progressPct: ev.progressPct, expected: ev.expected, stale: ev.stale, lastUpdatedAt: r.lastUpdatedAt || null, closedAt: r.closedAt || null
  };
}

const kpiView = (k) => ({
  id: key(k._id), client: key(k.client), name: k.name, description: k.description || '', source: k.source, metricKey: k.metricKey || null,
  metricLabel: k.metricKey && CATALOGUE[k.metricKey] ? CATALOGUE[k.metricKey].label : null,
  unit: k.unit, direction: k.direction, accumulates: k.accumulates, frequency: k.frequency, target: k.target == null ? null : k.target,
  tolerancePct: k.tolerancePct, isArchived: k.isArchived
});

// Current and previous period of each KPI, resolved (current rows are created first)
async function withResults(kpis, now) {
  const live = kpis.filter((k) => !k.isArchived);
  await Promise.all(live.map((k) => ensureResult(k, now)));
  const want = kpis.flatMap((k) => [getPeriod(k.frequency, now).start, shiftPeriod(k.frequency, now, -1).start]);
  const stored = await ClientKpiResult.find({ clientKpi: { $in: kpis.map((k) => k._id) }, periodStart: { $in: want } }).select('-entries').lean();
  return Promise.all(kpis.map(async (k) => {
    const cur = stored.find((r) => key(r.clientKpi) === key(k._id) && r.periodStart.getTime() === getPeriod(k.frequency, now).start.getTime());
    const prev = stored.find((r) => key(r.clientKpi) === key(k._id) && r.periodStart.getTime() === shiftPeriod(k.frequency, now, -1).start.getTime());
    return { ...kpiView(k), current: cur ? await resolve(k, cur, now) : null, previous: prev ? await resolve(k, prev, now) : null };
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------------------------------
async function loadClient(id) {
  const client = await Client.findById(id).select('companyName displayName accountManager').lean();
  if (!client) throw new AppError('Client not found', 404);
  return client;
}

async function listForClient(viewer, clientId, { archived = false } = {}, now = new Date()) {
  const client = await loadClient(clientId);
  const kpis = await ClientKpi.find({ client: client._id, isArchived: Boolean(archived) }).sort({ name: 1 }).lean();
  return { client: { id: key(client._id), name: clientName(client) }, canManage: canManage(viewer), canEnter: canEnter(viewer, client), kpis: await withResults(kpis, now) };
}

async function detail(viewer, id, now = new Date()) {
  const kpi = await ClientKpi.findById(id).lean();
  if (!kpi) throw new AppError('Client KPI not found', 404);
  const client = await loadClient(kpi.client);
  if (!kpi.isArchived) await ensureResult(kpi, now);
  const periods = listPeriods(kpi.frequency, now, 12);
  const stored = await ClientKpiResult.find({ clientKpi: kpi._id, periodStart: { $in: periods.map((p) => p.start) } }).sort({ periodStart: -1 }).lean();
  const history = await Promise.all(stored.map((r) => resolve(kpi, r, now)));
  const cur = stored.find((r) => r.periodStart.getTime() === getPeriod(kpi.frequency, now).start.getTime());
  const authors = new Map((await User.find({ _id: { $in: (cur ? cur.entries : []).map((e) => e.enteredBy) } }).select('firstName lastName').lean()).map((u) => [key(u._id), u]));
  return {
    ...kpiView(kpi), clientName: clientName(client), canManage: canManage(viewer), canEnter: canEnter(viewer, client),
    howCalculated: kpi.source === 'auto' ? CATALOGUE[kpi.metricKey].description : 'Entered manually by the account manager.',
    history,
    entries: (cur ? cur.entries : []).slice().reverse().slice(0, 20).map((e) => ({
      value: e.value, note: e.note || null, enteredAt: e.enteredAt,
      enteredBy: authors.get(key(e.enteredBy)) ? `${authors.get(key(e.enteredBy)).firstName} ${authors.get(key(e.enteredBy)).lastName}` : 'Deleted user'
    }))
  };
}

// Reports: every client's live KPIs for the current period
async function overview(now = new Date()) {
  const kpis = await ClientKpi.find({ isArchived: false }).sort({ name: 1 }).lean();
  const clients = new Map((await Client.find({ _id: { $in: [...new Set(kpis.map((k) => key(k.client)))] } }).select('companyName displayName').lean()).map((c) => [key(c._id), c]));
  const rows = await withResults(kpis, now);
  const byClient = new Map();
  for (const r of rows) {
    if (!byClient.has(r.client)) byClient.set(r.client, { client: { id: r.client, name: clientName(clients.get(r.client)) }, kpis: [] });
    byClient.get(r.client).kpis.push(r);
  }
  return [...byClient.values()].sort((a, b) => a.client.name.localeCompare(b.client.name));
}

// The client monthly report: results of periods that ended in `month` (monthly ones, and quarters ending in it)
async function forReport(clientId, month) {
  const kpis = await ClientKpi.find({ client: clientId }).lean();
  if (!kpis.length) return [];
  const stored = await ClientKpiResult.find({ clientKpi: { $in: kpis.map((k) => k._id) }, periodEnd: { $gt: month.start, $lte: month.end } }).select('-entries').lean();
  const byId = new Map(kpis.map((k) => [key(k._id), k]));
  return stored.map((r) => {
    const k = byId.get(key(r.clientKpi));
    return { name: k.name, unit: k.unit, direction: k.direction, period: getPeriod(k.frequency, r.periodStart).label, target: r.target, actual: r.actual, status: r.status, state: r.state };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------------------------------
const audit = (viewer, client, action, description) => AuditLog.log({ user: viewer._id, action, entity: 'client', entityId: client, description });

async function create(viewer, input, now = new Date()) {
  const client = await loadClient(input.client);
  const doc = {
    client: client._id, name: input.name, description: input.description || '', source: input.source, frequency: input.frequency || 'monthly',
    target: input.target == null ? null : input.target, tolerancePct: input.tolerancePct == null ? 10 : input.tolerancePct, createdBy: viewer._id,
    createdAt: now // the KPI exists from now: earlier periods are not judged
  };
  if (input.source === 'auto') {
    const m = CATALOGUE[input.metricKey];
    if (!m) throw new AppError('Choose what to measure.', 400);
    Object.assign(doc, { metricKey: input.metricKey, unit: m.unit, direction: m.direction, accumulates: m.accumulates });
  } else {
    if (!input.unit || !input.direction || typeof input.accumulates !== 'boolean') throw new AppError('Choose the unit, direction and whether it builds up over the period.', 400);
    Object.assign(doc, { metricKey: null, unit: input.unit, direction: input.direction, accumulates: input.accumulates });
  }
  const kpi = await ClientKpi.create(doc);
  await ensureResult(kpi.toObject(), now);
  await audit(viewer, client._id, 'create', `Added the client KPI "${kpi.name}"`);
  return detail(viewer, kpi._id, now);
}

// Name, description, target and tolerance. A new target applies to the open period and later ones.
async function update(viewer, id, input, now = new Date()) {
  const kpi = await ClientKpi.findById(id).lean();
  if (!kpi) throw new AppError('Client KPI not found', 404);
  const set = { updatedBy: viewer._id };
  for (const f of ['name', 'description', 'target', 'tolerancePct']) if (input[f] !== undefined) set[f] = input[f];
  await ClientKpi.updateOne({ _id: kpi._id }, { $set: set });
  const snap = {};
  if (input.target !== undefined) snap.target = input.target;
  if (input.tolerancePct !== undefined) snap.tolerancePct = input.tolerancePct;
  if (Object.keys(snap).length) await ClientKpiResult.updateMany({ clientKpi: kpi._id, state: 'open' }, { $set: snap });
  await audit(viewer, kpi.client, 'update', `Edited the client KPI "${set.name || kpi.name}"`);
  return detail(viewer, kpi._id, now);
}

async function setArchived(viewer, id, archived, now = new Date()) {
  const kpi = await ClientKpi.findByIdAndUpdate(id, { $set: { isArchived: archived, updatedBy: viewer._id } }, { new: true }).lean();
  if (!kpi) throw new AppError('Client KPI not found', 404);
  await audit(viewer, kpi.client, 'update', `${archived ? 'Archived' : 'Restored'} the client KPI "${kpi.name}"`);
  return detail(viewer, kpi._id, now);
}

async function addEntry(viewer, id, input, now = new Date()) {
  const kpi = await ClientKpi.findById(id).lean();
  if (!kpi) throw new AppError('Client KPI not found', 404);
  if (kpi.source !== 'manual') throw new AppError('This KPI is calculated automatically.', 400);
  if (kpi.isArchived) throw new AppError('This KPI is archived.', 400);
  const client = await loadClient(kpi.client);
  if (!canEnter(viewer, client)) throw new AppError("Only the client's account manager or someone who can edit clients can enter values.", 403);
  if (typeof input.value !== 'number' || !Number.isFinite(input.value)) throw new AppError('Enter a valid number.', 400);
  if (kpi.unit === 'count' && (!Number.isInteger(input.value) || input.value < 0)) throw new AppError('Enter a whole number, zero or more.', 400);

  const period = getPeriod(kpi.frequency, input.periodStart ? new Date(input.periodStart) : now);
  if (period.start > now) throw new AppError("That period hasn't started yet.", 400);
  if (period.end <= new Date(kpi.createdAt)) throw new AppError('This KPI did not exist in that period.', 400);
  if (!canManage(viewer) && now.getTime() >= period.end.getTime() + LATE_ENTRY_GRACE_DAYS * DAY_MS) {
    throw new AppError('Updates for this period are closed. Ask someone who can edit clients to correct it.', 403);
  }
  const r = await ensureResult(kpi, period.start);
  const ended = r.state === 'closed' || now >= r.periodEnd;
  const note = input.note == null ? '' : String(input.note).trim();
  const ev = evaluate({
    actual: input.value, target: r.target, direction: kpi.direction, tolerancePct: r.tolerancePct, accumulates: kpi.accumulates,
    state: ended ? 'closed' : 'open', effectiveStart: r.effectiveStart, periodEnd: r.periodEnd, now, unit: kpi.unit, source: 'manual', lastUpdatedAt: now, frequency: kpi.frequency
  });
  const set = { actual: input.value, lastUpdatedAt: now, lastUpdatedBy: viewer._id, status: ev.status, explanation: ev.explanation };
  if (r.state === 'open' && ended) Object.assign(set, { state: 'closed', closedAt: now });
  const updated = await ClientKpiResult.findOneAndUpdate({ _id: r._id }, { $set: set, $push: { entries: { value: input.value, note: note || undefined, enteredBy: viewer._id, enteredAt: now } } }, { new: true, lean: true });
  await audit(viewer, client._id, 'update', `Entered ${input.value} for the client KPI "${kpi.name}" (${period.label})`);
  return resolve(kpi, updated, now);
}

// Daily: freeze every finished period (value, status, target). A metric that fails stays open and is retried.
async function closeDuePeriods(now = new Date()) {
  const due = await ClientKpiResult.find({ state: 'open', periodEnd: { $lte: now } }).select('-entries').lean();
  if (!due.length) return { closed: 0, skipped: 0 };
  const kpis = new Map((await ClientKpi.find({ _id: { $in: due.map((r) => r.clientKpi) } }).lean()).map((k) => [key(k._id), k]));
  let closed = 0;
  let skipped = 0;
  for (const r of due) {
    const kpi = kpis.get(key(r.clientKpi));
    if (!kpi) continue;
    let actual = r.actual;
    if (kpi.source === 'auto') {
      try { actual = await computeAuto(kpi.metricKey, kpi.client, r.periodStart, r.periodEnd, r.periodEnd); } catch (err) { skipped += 1; continue; }
    }
    const metric = kpi.source === 'auto' ? CATALOGUE[kpi.metricKey] : null;
    const ev = evaluate({
      actual, target: r.target, direction: kpi.direction, tolerancePct: r.tolerancePct, accumulates: kpi.accumulates, state: 'closed',
      effectiveStart: r.effectiveStart, periodEnd: r.periodEnd, now, unit: kpi.unit, source: kpi.source, lastUpdatedAt: r.lastUpdatedAt,
      frequency: kpi.frequency, noDataNote: metric && metric.noDataNote
    });
    const res = await ClientKpiResult.updateOne({ _id: r._id, state: 'open' }, { $set: { state: 'closed', closedAt: now, actual: actual == null ? null : actual, status: ev.status, explanation: ev.explanation } });
    closed += res.modifiedCount || 0;
  }
  return { closed, skipped };
}

module.exports = {
  CATALOGUE, publicCatalogue, computeAuto, ensureResult,
  listForClient, detail, overview, forReport, create, update, setArchived, addEntry, closeDuePeriods
};

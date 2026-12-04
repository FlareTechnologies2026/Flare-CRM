// KPI events: markers on KPI history charts. Everyone signed in can read them (they explain history); people with
// kpis.manage add and remove them. An event without a KPI applies to every KPI's chart.
const KpiEvent = require('../../models/KpiEvent');
const KpiDefinition = require('../../models/KpiDefinition');
const AuditLog = require('../../models/AuditLog');
const { AppError } = require('../../middleware/errorHandler');

const key = (id) => String(id);
const view = (e) => ({ id: key(e._id), title: e.title, date: e.date, definition: e.definition ? key(e.definition) : null });

// Events for one KPI (its own plus the ones for every KPI) or, without definitionId, all of them, in [from, to)
async function list({ definitionId = null, from = null, to = null } = {}) {
  const filter = {};
  if (definitionId) filter.definition = { $in: [null, definitionId] };
  if (from || to) filter.date = { ...(from ? { $gte: new Date(from) } : {}), ...(to ? { $lt: new Date(to) } : {}) };
  return (await KpiEvent.find(filter).sort({ date: 1 }).limit(500).lean()).map(view);
}

async function create(viewer, { title, date, definition = null }) {
  if (definition && !(await KpiDefinition.exists({ _id: definition }))) throw new AppError('KPI not found', 404);
  const e = await KpiEvent.create({ title, date, definition: definition || null, createdBy: viewer._id });
  await AuditLog.log({ user: viewer._id, action: 'create', entity: 'kpi', entityId: e._id, description: `Added the KPI event "${e.title}"` });
  return view(e);
}

async function remove(viewer, id) {
  const e = await KpiEvent.findByIdAndDelete(id).lean();
  if (!e) throw new AppError('Event not found', 404);
  await AuditLog.log({ user: viewer._id, action: 'delete', entity: 'kpi', entityId: e._id, description: `Removed the KPI event "${e.title}"` });
  return view(e);
}

module.exports = { list, create, remove };

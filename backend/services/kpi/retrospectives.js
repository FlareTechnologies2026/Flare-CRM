// Retrospectives: a short "what happened / next step" note on a KPI period that ended below target (missed, partially
// met or not reported). Written by the owner or a KPI manager (an entry on someone's behalf is audit-logged), shown on
// the KPI page and in the next monthly performance report. An empty text removes the note.
const KpiPeriodResult = require('../../models/KpiPeriodResult');
const KpiDefinition = require('../../models/KpiDefinition');
const AuditLog = require('../../models/AuditLog');
const { AppError } = require('../../middleware/errorHandler');
const results = require('./results');

const MAX_LENGTH = 500;
const key = (id) => String(id);

async function setRetrospective(viewer, resultId, { text }, now = new Date()) {
  const result = await KpiPeriodResult.findById(resultId).select('-entries').lean();
  if (!result) throw new AppError('KPI result not found', 404);
  const isOwner = key(result.owner) === key(viewer._id);
  if (!isOwner && !results.isManager(viewer)) throw new AppError('You can only write notes on your own KPIs.', 403);
  if (result.state !== 'closed' || !results.RETRO_STATUSES.includes(result.status)) {
    throw new AppError('A note can be added once a period has ended below target (missed, partially met or not reported).', 400);
  }
  const value = text == null ? '' : String(text).trim();
  if (value.length > MAX_LENGTH) throw new AppError(`Keep the note to ${MAX_LENGTH} characters.`, 400);

  const update = value ? { $set: { retrospective: { text: value, by: viewer._id, at: now } } } : { $set: { retrospective: null } };
  const updated = await KpiPeriodResult.findOneAndUpdate({ _id: result._id }, update, { new: true, lean: true });
  if (!isOwner) {
    const def = await KpiDefinition.findById(result.definition).select('name').lean();
    await AuditLog.log({
      user: viewer._id, action: 'update', entity: 'kpi', entityId: result.assignment,
      description: `${value ? 'Wrote' : 'Removed'} the retrospective on "${def ? def.name : 'a KPI'}" on behalf of the owner`
    });
  }
  return (await results.resolve([updated], now, { viewer }))[0];
}

module.exports = { MAX_LENGTH, setRetrospective };

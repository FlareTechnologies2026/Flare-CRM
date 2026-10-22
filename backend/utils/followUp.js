// Follow-up state is derived, never stored: an open, active lead whose next follow-up date (IST) is before today is
// overdue. Won and Lost leads, and deleted ones, never count even if a date is still stored on them.
const { isOpen, OPEN_STAGES, stageQuery } = require('./leadStages');
const { todayKey, daysBetween } = require('./istDate');

// 'overdue' | 'due_today' | 'upcoming' | 'missing' | 'none' (closed or deleted: nothing to follow up)
function followUpState(lead, now = new Date()) {
  if (lead.isActive === false || !isOpen(lead.stage)) return { state: 'none' };
  if (!lead.nextFollowUpDate) return { state: 'missing' };
  const today = todayKey(now);
  if (lead.nextFollowUpDate < today) return { state: 'overdue', daysOverdue: daysBetween(lead.nextFollowUpDate, today) };
  if (lead.nextFollowUpDate === today) return { state: 'due_today' };
  return { state: 'upcoming', daysUntil: daysBetween(today, lead.nextFollowUpDate) };
}

// Mongo filters for the same states (open, active leads only).
const openActive = () => ({ isActive: true, stage: stageQuery(OPEN_STAGES) });

const followUpFilter = (state, now = new Date()) => {
  const today = todayKey(now);
  const base = openActive();
  switch (state) {
    case 'overdue': return { ...base, nextFollowUpDate: { $lt: today, $gt: '' } };
    case 'due_today': return { ...base, nextFollowUpDate: today };
    case 'upcoming': return { ...base, nextFollowUpDate: { $gt: today } };
    case 'missing': return { ...base, $or: [{ nextFollowUpDate: null }, { nextFollowUpDate: { $exists: false } }, { nextFollowUpDate: '' }] };
    default: return null;
  }
};

module.exports = { followUpState, followUpFilter };

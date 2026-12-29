// Who works from home on which day: every working Saturday (everyone, always), an approved WFH request, or a day the
// superadmin declared. Read by check-in (the location is then not checked) and by every day status. Importing this file has
// no side effects.
const AttendanceRequest = require('../models/AttendanceRequest');
const WfhDeclaration = require('../models/WfhDeclaration');
const { isWorkingDay } = require('../utils/leaveDays');
const { weekdayOf } = require('../utils/istDate');

// A Saturday that is a company holiday stays a day off, not a WFH day.
const isWfhSaturday = (date) => weekdayOf(date) === 6 && isWorkingDay(date);

// For these people and dates (inclusive). Returns (userId, date) -> boolean.
async function loadWfh({ userIds, from, to }) {
  const date = { $gte: from, $lte: to };
  const [requests, declared] = await Promise.all([
    AttendanceRequest.find({ user: { $in: userIds }, type: 'wfh', status: 'Approved', date }).select('user date').lean(),
    WfhDeclaration.find({ isActive: true, date, $or: [{ scope: 'all' }, { users: { $in: userIds } }] }).select('date scope users').lean()
  ]);
  const everyone = new Set();
  const some = new Set(requests.map((r) => `${r.user}|${r.date}`));
  for (const d of declared) {
    if (d.scope === 'all') everyone.add(d.date);
    else for (const id of d.users || []) some.add(`${id}|${d.date}`);
  }
  return (userId, day) => isWfhSaturday(day) || everyone.has(day) || some.has(`${userId}|${day}`);
}

const isWfhDay = async (userId, date) => (await loadWfh({ userIds: [userId], from: date, to: date }))(userId, date);

module.exports = { loadWfh, isWfhDay, isWfhSaturday };

// Clears the exact location of old punches: latitude, longitude and accuracy, and nothing else. The time, the result, the
// flags, the distance and the note stay. It is called by the leave tick (routes/cron.js) and does NOTHING unless
// ATTENDANCE_LOCATION_CLEANUP=true is set on the server, which needs the owner's approval because it cannot be undone.
// Importing this file has no side effects.
const AttendanceDay = require('../models/AttendanceDay');
const { getPolicy } = require('./attendance');
const { locationCleanupEnabled } = require('../utils/featureFlags');
const { todayKey, addDays } = require('../utils/istDate');

const FIELDS = ['checkIn', 'checkOut'].flatMap((punch) => ['lat', 'lng', 'accuracy'].map((f) => `${punch}.${f}`));

// Days older than the policy's locationRetentionDays that still hold a location
async function oldLocations(now) {
  const { locationRetentionDays } = await getPolicy();
  return { date: { $lt: addDays(todayKey(now), -locationRetentionDays) }, $or: FIELDS.map((f) => ({ [f]: { $exists: true } })) };
}

// How many days a run would clear. Only reads, so it can be checked before the clean-up is switched on.
const countOldLocations = async ({ now = new Date() } = {}) => AttendanceDay.countDocuments(await oldLocations(now));

async function clearOldLocations({ now = new Date() } = {}) {
  if (!locationCleanupEnabled()) return { status: 'off' };
  const result = await AttendanceDay.updateMany(await oldLocations(now), { $unset: Object.fromEntries(FIELDS.map((f) => [f, 1])) }, { timestamps: false });
  return { status: 'ran', cleared: result.modifiedCount };
}

module.exports = { countOldLocations, clearOldLocations };

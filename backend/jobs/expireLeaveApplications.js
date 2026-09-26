const Leave = require('../models/Leave');

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

async function expireLeaveApplications() {
  const cutoff = new Date(Date.now() - TWENTY_FOUR_HOURS_MS);
  const result = await Leave.updateMany(
    { status: 'Pending', createdAt: { $lte: cutoff } },
    { status: 'Expired' }
  );
  if (result.modifiedCount > 0) {
    console.log(`[expireLeaveApplications] Expired ${result.modifiedCount} leave application(s)`);
  }
  return result;
}

module.exports = { expireLeaveApplications };

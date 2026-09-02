const cron = require('node-cron');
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
}

function startLeaveExpirationJob() {
  // Every 15 minutes — a 24-hour window needs tighter lag than the daily
  // done-card job. Worst case a pending leave sits expired-but-unmarked
  // for ~15 minutes past the true cutoff.
  cron.schedule('*/15 * * * *', expireLeaveApplications);
}

module.exports = { startLeaveExpirationJob, expireLeaveApplications };

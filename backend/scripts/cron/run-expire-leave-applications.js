require('dotenv').config();
const mongoose = require('mongoose');
const { expireLeaveApplications } = require('../../jobs/expireLeaveApplications');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[${new Date().toISOString()}] [expireLeaveApplications] Connected. Running job...`);
  await expireLeaveApplications();
  console.log(`[${new Date().toISOString()}] [expireLeaveApplications] Completed successfully.`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(`[${new Date().toISOString()}] [expireLeaveApplications] FAILED:`, err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

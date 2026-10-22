// Run by a GitHub Actions workflow, which passes MONGODB_URI. No .env is loaded here on purpose.
const mongoose = require('mongoose');
const { expireLeaveApplications } = require('../../jobs/expireLeaveApplications');

async function main() {
  // Only the scheduled GitHub Actions workflow may run this against the real database (GitHub sets GITHUB_ACTIONS=true).
  if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Refusing to run: this job may only run from the GitHub Actions workflow');
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[${new Date().toISOString()}] [expireLeaveApplications] Connected. Running job...`);
  await expireLeaveApplications();
  console.log(`[${new Date().toISOString()}] [expireLeaveApplications] Completed successfully.`);
  await mongoose.disconnect();
  process.exit(0);
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(`[${new Date().toISOString()}] [expireLeaveApplications] FAILED:`, err);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { main };

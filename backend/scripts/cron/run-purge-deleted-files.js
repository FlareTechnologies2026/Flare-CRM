require('dotenv').config();
const mongoose = require('mongoose');
const { purgeDeletedFiles } = require('../../jobs/purgeDeletedFiles');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[${new Date().toISOString()}] [purgeDeletedFiles] Connected. Running job...`);
  await purgeDeletedFiles();
  console.log(`[${new Date().toISOString()}] [purgeDeletedFiles] Completed successfully.`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(`[${new Date().toISOString()}] [purgeDeletedFiles] FAILED:`, err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

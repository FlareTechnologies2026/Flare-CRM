require('dotenv').config();
const mongoose = require('mongoose');
const { archiveDoneCards } = require('../../jobs/archiveDoneCards');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[${new Date().toISOString()}] [archiveDoneCards] Connected. Running job...`);
  await archiveDoneCards();
  console.log(`[${new Date().toISOString()}] [archiveDoneCards] Completed successfully.`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(`[${new Date().toISOString()}] [archiveDoneCards] FAILED:`, err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

require('dotenv').config();
const mongoose = require('mongoose');
const { expireDoneCards } = require('../../jobs/expireDoneCards');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[${new Date().toISOString()}] [expireDoneCards] Connected. Running job...`);
  await expireDoneCards();
  console.log(`[${new Date().toISOString()}] [expireDoneCards] Completed successfully.`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(`[${new Date().toISOString()}] [expireDoneCards] FAILED:`, err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

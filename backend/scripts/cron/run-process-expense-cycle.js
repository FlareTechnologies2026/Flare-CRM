require('dotenv').config();
const mongoose = require('mongoose');
const { processExpenseCycle } = require('../../jobs/processExpenseCycle');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[${new Date().toISOString()}] [processExpenseCycle] Connected. Running job...`);
  await processExpenseCycle();
  console.log(`[${new Date().toISOString()}] [processExpenseCycle] Completed successfully.`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(`[${new Date().toISOString()}] [processExpenseCycle] FAILED:`, err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

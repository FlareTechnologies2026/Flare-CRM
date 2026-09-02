/**
 * One-time reset: mark every currently-unsettled expense as settled as of
 * now, with no email sent. All prior balances were already communicated
 * through the old immediate-email system before the 15-day consolidation
 * feature existed, so there's nothing left to notify anyone about — this
 * just draws a clean line so cycle totals start fresh from today.
 * Run once, after deploying this feature: node scripts/reset-expense-balances.js
 */
require('dotenv').config();
const mongoose = require('mongoose');

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI is required'); process.exit(1); }
  await mongoose.connect(uri);
  const result = await mongoose.connection.db.collection('expenses').updateMany(
    { settledAt: null },
    { $set: { settledAt: new Date() } }
  );
  console.log(`Reset expense balances: matched=${result.matchedCount}, modified=${result.modifiedCount}`);
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error(err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

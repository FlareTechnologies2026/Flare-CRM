// One-off: rename the "Food" expense category to "Snacks" on existing expenses.
// Safe to re-run (matches nothing once migrated). Run: node scripts/migrate-food-to-snacks.js
require('dotenv').config();
const mongoose = require('mongoose');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  // Raw collection update: the Expense schema enum no longer allows 'Food'.
  const result = await mongoose.connection.collection('expenses')
    .updateMany({ category: 'Food' }, { $set: { category: 'Snacks' } });
  console.log(`Migrated ${result.modifiedCount} expense(s) from Food to Snacks`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

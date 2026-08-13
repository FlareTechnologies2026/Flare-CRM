/**
 * One-time cleanup: unset removed Project fields from existing documents.
 * Run: node scripts/cleanup-project-fields.js
 */
require('dotenv').config();
const mongoose = require('mongoose');

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const result = await mongoose.connection.db.collection('projects').updateMany(
    {},
    {
      $unset: {
        service: '',
        billingType: '',
        technologies: '',
        estimatedEndDate: '',
        'budget.estimated': ''
      }
    }
  );

  console.log(`Cleaned projects: matched=${result.matchedCount}, modified=${result.modifiedCount}`);
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error(err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

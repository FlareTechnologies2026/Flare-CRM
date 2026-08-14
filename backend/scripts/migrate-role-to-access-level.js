/**
 * One-time migration: collapse legacy role values (sales, project_manager,
 * developer) into the new 4-value Access Level model ('fte'), and apply the
 * 'fte' default permission set to affected users.
 * Run: node scripts/migrate-role-to-access-level.js
 */
require('dotenv').config();
const mongoose = require('mongoose');
const ACCESS_LEVEL_DEFAULTS = require('../utils/accessLevelDefaults');

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const result = await mongoose.connection.db.collection('users').updateMany(
    { role: { $in: ['sales', 'project_manager', 'developer'] } },
    { $set: { role: 'fte', permissions: ACCESS_LEVEL_DEFAULTS.fte } }
  );
  console.log(`Migrated users: matched=${result.matchedCount}, modified=${result.modifiedCount}`);
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error(err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

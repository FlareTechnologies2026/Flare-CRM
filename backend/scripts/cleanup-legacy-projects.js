// Run ONLY after the Projects -> Boards migration is signed off. Dry run by default; --apply writes.
//
//   npm run cleanup:legacy-projects              dry run: prints what would change
//   npm run cleanup:legacy-projects -- --apply   do it (take a mongodump first)
//
// It removes the legacy `project`, `status` and `fileLink` fields from cards that were migrated, and the projects.*
// permissions from users and roles. It NEVER drops the `projects` collection: deleting that data is a manual decision,
// made after a backup. After it has run, also delete the projects.* entries from the permission lists in code
// (utils/permissions.js, models/User.js, middleware/validate.js).
require('dotenv').config();
const mongoose = require('mongoose');

require('../models');
const Card = require('../models/Card');
const User = require('../models/User');
const Role = require('../models/Role');

const PERM_SUFFIXES = ['view', 'create', 'edit', 'delete'];

async function run({ apply = false } = {}) {
  const report = { mode: apply ? 'apply' : 'dry-run' };

  // Only cards the migration has already placed on a board: never touch an unmigrated card
  const cardFilter = { board: { $ne: null }, $or: [{ project: { $exists: true } }, { status: { $exists: true } }, { fileLink: { $exists: true } }] };
  report.cards = { affected: await Card.collection.countDocuments(cardFilter) };
  report.unmigratedCards = await Card.collection.countDocuments({ $or: [{ board: null }, { board: { $exists: false } }], project: { $exists: true } });

  const perms = PERM_SUFFIXES.map((s) => `projects.${s}`);
  report.permissions = {
    users: await User.collection.countDocuments({ permissions: { $in: perms } }),
    roles: await Role.collection.countDocuments({ permissions: { $in: perms } })
  };

  if (report.unmigratedCards > 0) {
    report.blocked = `${report.unmigratedCards} card(s) still have a project but no board. Run the migration first.`;
    return report;
  }

  if (apply) {
    const res = await Card.collection.updateMany(cardFilter, { $unset: { project: '', status: '', fileLink: '' } });
    report.cards.modified = res.modifiedCount;
    await User.collection.updateMany({ permissions: { $in: perms } }, { $pull: { permissions: { $in: perms } } });
    await Role.collection.updateMany({ permissions: { $in: perms } }, { $pull: { permissions: { $in: perms } } });
  }
  return report;
}

if (require.main === module) {
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(`[${new Date().toISOString()}] [cleanup-legacy-projects] Connected.`);
    const report = await run({ apply: process.argv.includes('--apply') });
    console.log(JSON.stringify(report, null, 2));
    if (report.mode === 'dry-run') console.log('Dry run only: nothing was written. Re-run with --apply to clean up.');
    await mongoose.disconnect();
    process.exit(report.blocked ? 2 : 0);
  })().catch(async (err) => {
    console.error(`[${new Date().toISOString()}] [cleanup-legacy-projects] FAILED:`, err);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { run };

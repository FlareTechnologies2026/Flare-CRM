// Read-only report: counts what the removed Projects feature left behind in the database. Writes nothing, ever.
// The code ignores all of it, so none of it is harmful; this only shows what could be tidied up by hand after a backup.
//   npm run report:retired-project-data   (set MONGODB_URI in the shell first)
const mongoose = require('mongoose');
const { assertSafeToRun } = require('../utils/safeScript');

const RETIRED_PERMISSIONS = { $in: ['projects.view', 'projects.create', 'projects.edit', 'projects.delete'] };
const CHECKS = [
  ['users', 'users holding projects.* permissions', { permissions: RETIRED_PERMISSIONS }],
  ['roles', 'roles holding projects.* permissions', { permissions: RETIRED_PERMISSIONS }],
  ['cards', 'cards with legacy project / status / fileLink / legacy fields', { $or: [{ project: { $exists: true } }, { status: { $exists: true } }, { fileLink: { $exists: true } }, { legacy: { $exists: true } }] }],
  ['cardcompletions', 'completion rows with a project field', { project: { $exists: true } }],
  ['boards', 'boards with legacyProject / legacy fields', { $or: [{ legacyProject: { $exists: true } }, { legacy: { $exists: true } }] }],
  ['meetings', 'meetings with a project link', { project: { $exists: true } }],
  ['invoices', 'invoices with a project link', { project: { $exists: true } }],
  ['quotes', 'quotes with convertedToProject', { convertedToProject: { $exists: true } }],
  ['projects', 'documents in the old projects collection', {}]
];

async function report(db) {
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const rows = [];
  for (const [collection, label, filter] of CHECKS) {
    rows.push({ label, count: names.has(collection) ? await db.collection(collection).countDocuments(filter) : 0 });
  }
  return rows;
}

if (require.main === module) {
  (async () => {
    assertSafeToRun({ scriptName: 'report-retired-project-data' });
    await mongoose.connect(process.env.MONGODB_URI);
    for (const { label, count } of await report(mongoose.connection.db)) console.log(`${String(count).padStart(7)}  ${label}`);
    await mongoose.disconnect();
  })().catch(async (err) => {
    console.error(err.message);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { report };

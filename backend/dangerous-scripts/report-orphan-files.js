// Read-only report: stored files that no entry references, and entries whose file is missing.
// Run before any storage migration:  npm run report:orphan-files   (needs MONGODB_URI set in the shell; reads only)
const mongoose = require('mongoose');
const Lead = require('../models/Lead');
const Client = require('../models/Client');
const fileStorage = require('../services/fileStorage');
const { assertSafeToRun } = require('../utils/safeScript');

async function main() {
  assertSafeToRun({ scriptName: 'report-orphan-files' });
  await mongoose.connect(process.env.MONGODB_URI);
  const referenced = new Map(); // "driver:key" -> where
  for (const [Model, label] of [[Lead, 'lead'], [Client, 'client']]) {
    const docs = await Model.find({ 'documentation.kind': 'file' }).select('documentation').lean();
    for (const d of docs) {
      for (const e of d.documentation) {
        if (e.kind === 'file' && e.file) referenced.set(`${e.file.driver}:${e.file.key}`, `${label} ${d._id} "${e.title}"`);
      }
    }
  }
  const stored = await fileStorage.listAll();
  const storedKeys = new Set(stored.map((f) => `${f.driver}:${f.key}`));

  const orphans = stored.filter((f) => !referenced.has(`${f.driver}:${f.key}`));
  console.log(`Stored files: ${stored.length}. Referenced by entries: ${referenced.size}.`);
  console.log(`\nStored but not referenced (${orphans.length}):`);
  orphans.forEach((f) => console.log(`  ${f.driver}:${f.key}  ${f.size} bytes  deletedAt=${f.deletedAt ? f.deletedAt.toISOString() : 'no'}`));
  const missing = [...referenced].filter(([k]) => !storedKeys.has(k));
  console.log(`\nReferenced but missing from storage (${missing.length}):`);
  missing.forEach(([k, where]) => console.log(`  ${k}  <- ${where}`));
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(err.message);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { main };

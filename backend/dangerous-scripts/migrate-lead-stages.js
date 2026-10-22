// One-time migration for the leads pipeline revamp: renames the lead stages stored in the database.
//   qualified -> contacted      proposal -> proposal_sent      (new, negotiation, won, lost keep their names)
//
// WHAT IT WRITES: only the `stage` field of leads that still carry an old name. It never touches stageHistory,
// activities or any other field, never deletes, never creates a lead. Running it twice changes nothing the second time.
// It talks to the collection directly (no model hooks), so `updatedAt` is not touched either.
// The app reads both old and new names (utils/leadStages.js), so it works before and after this runs.
//
//   npm run migrate:lead-stages                        dry run: prints counts, writes nothing
//   npm run migrate:lead-stages -- --apply             renames the stages
//   npm run migrate:lead-stages -- --backfill-keys     (dry run) shows leads that lack phoneKey / linkedinKey
//   npm run migrate:lead-stages -- --backfill-keys --apply    fills ONLY the missing keys (duplicate detection)
//   npm run migrate:lead-stages -- --rollback --apply  reverse rename (see the warning below)
//
// OPERATING PROCEDURE (a person does this, never an agent):
//   1. Deploy the code first.
//   2. Take a fresh backup of the production database (Atlas M0 has no automated backups) and confirm it.
//   3. In a terminal used only for this: set MONGODB_URI by hand (there is no default and no .env is loaded), make sure
//      NODE_ENV is not "production" in THAT terminal, run the dry run, and compare the counts with the dashboard.
//   4. Run with --apply, then run again (expect zero changes), and check the app.
//   5. Close the terminal.
//
// --rollback: only safe immediately after --apply. Leads moved to Contacted or Proposal Sent AFTER launch would be
// rolled back too. Later recovery is from the backup.
//
// This is the one script meant to be pointed at the real database, by the owner, so it does not require localhost
// (destructive: false). It still refuses NODE_ENV=production, needs MONGODB_URI in the shell, and prints only the host
// and database name, never credentials.
const mongoose = require('mongoose');
const { assertSafeToRun } = require('../utils/safeScript');
const { LEGACY_STAGE_MAP, normalizeStage } = require('../utils/leadStages');
const { phoneKey, linkedinKey } = require('../utils/leadKeys');
const { isPlaceholderEmail } = require('../utils/placeholderEmail');

const FORWARD = LEGACY_STAGE_MAP;
const REVERSE = Object.fromEntries(Object.entries(LEGACY_STAGE_MAP).map(([oldName, newName]) => [newName, oldName]));
const CLOSED = ['won', 'lost'];

const { connection } = mongoose;
const leads = () => connection.collection('leads');

async function stageCounts() {
  const rows = await leads().aggregate([{ $group: { _id: '$stage', n: { $sum: 1 } } }]).toArray();
  return Object.fromEntries(rows.map((r) => [r._id === null || r._id === undefined ? '(none)' : r._id, r.n]));
}

// For each name in `map`, how many leads carry it, and (with apply) rename them. Only `stage` is written.
async function renameStages({ map, apply }) {
  const result = {};
  for (const [from, to] of Object.entries(map)) {
    const count = await leads().countDocuments({ stage: from });
    result[`${from} -> ${to}`] = count;
    if (apply && count > 0) await leads().updateMany({ stage: from }, { $set: { stage: to } });
  }
  return result;
}

// Read-only figures to compare with the dashboard before applying.
async function qualityCounts() {
  const active = { isActive: { $ne: false } };
  const open = { ...active, stage: { $nin: CLOSED } };
  const noValue = (field) => ({ $or: [{ [field]: null }, { [field]: { $exists: false } }, { [field]: '' }] });
  const [openNoOwner, openNoFollowUp, noCategory, rows] = await Promise.all([
    leads().countDocuments({ ...open, ...noValue('assignedTo') }),
    leads().countDocuments({ ...open, ...noValue('nextFollowUpDate') }),
    leads().countDocuments({ ...active, ...noValue('category') }),
    leads().find(active, { projection: { email: 1, tags: 1, phone: 1, linkedinUrl: 1 } }).toArray()
  ]);
  const seen = { email: new Map(), phone: new Map(), linkedin: new Map() };
  const bump = (map, key) => { if (key) map.set(key, (map.get(key) || 0) + 1); };
  let placeholders = 0;
  rows.forEach((r) => {
    if (isPlaceholderEmail(r.email, r.tags)) placeholders += 1;
    else bump(seen.email, String(r.email || '').toLowerCase());
    bump(seen.phone, phoneKey(r.phone));
    bump(seen.linkedin, linkedinKey(r.linkedinUrl));
  });
  const groups = (map) => [...map.values()].filter((n) => n > 1).length;
  return {
    'open leads without an owner': openNoOwner,
    'open leads without a follow-up date': openNoFollowUp,
    'leads without a category': noCategory,
    'leads with a placeholder email': placeholders,
    'possible duplicate groups (email / phone / LinkedIn)': `${groups(seen.email)} / ${groups(seen.phone)} / ${groups(seen.linkedin)}`
  };
}

// Fills phoneKey / linkedinKey only where they are missing. Existing keys are never changed.
async function backfillKeys({ apply }) {
  let scanned = 0;
  let toFill = 0;
  let batch = [];
  const flush = async () => {
    if (apply && batch.length) await leads().bulkWrite(batch, { ordered: false });
    batch = [];
  };
  const missing = (field) => ({ $or: [{ [field]: null }, { [field]: { $exists: false } }, { [field]: '' }] });
  const cursor = leads().find({ $or: [missing('phoneKey'), missing('linkedinKey')] }, { projection: { phone: 1, linkedinUrl: 1, phoneKey: 1, linkedinKey: 1 } });
  for await (const lead of cursor) {
    scanned += 1;
    const set = {};
    if (!lead.phoneKey && phoneKey(lead.phone)) set.phoneKey = phoneKey(lead.phone);
    if (!lead.linkedinKey && linkedinKey(lead.linkedinUrl)) set.linkedinKey = linkedinKey(lead.linkedinUrl);
    if (!Object.keys(set).length) continue;
    toFill += 1;
    batch.push({ updateOne: { filter: { _id: lead._id }, update: { $set: set } } });
    if (batch.length >= 500) await flush();
  }
  await flush();
  return { scanned, toFill };
}

const printTable = (title, obj) => {
  console.log(`\n${title}`);
  Object.entries(obj).forEach(([k, v]) => console.log(`  ${k}: ${v}`));
};

async function run({ apply = false, rollback = false, keys = false } = {}) {
  const before = await stageCounts();
  printTable('Stage counts now (stored values)', before);

  if (keys) {
    const res = await backfillKeys({ apply });
    printTable(`Duplicate-detection keys: leads scanned ${res.scanned}`, { [apply ? 'leads filled' : 'leads that would be filled']: res.toFill });
  } else {
    if (rollback) console.log('\nWARNING: --rollback is only safe immediately after --apply. Leads moved to Contacted or Proposal Sent after launch will be rolled back too. Later recovery is from the backup.');
    const done = await renameStages({ map: rollback ? REVERSE : FORWARD, apply });
    printTable(apply ? 'Stages renamed' : 'Stages that would be renamed', done);
    if (apply) printTable('Stage counts after', await stageCounts());
  }

  printTable('Data quality (read only, compare with the dashboard)', await qualityCounts());
  return { before };
}

if (require.main === module) {
  (async () => {
    const { apply } = assertSafeToRun({ scriptName: 'migrate-lead-stages', destructive: false });
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(`[${new Date().toISOString()}] [migrate-lead-stages] Connected.`);
    await run({ apply, rollback: process.argv.includes('--rollback'), keys: process.argv.includes('--backfill-keys') });
    if (!apply) console.log('\nDry run only: nothing was written. Re-run with --apply to write.');
    await mongoose.disconnect();
    process.exit(0);
  })().catch(async (err) => {
    console.error(`[${new Date().toISOString()}] [migrate-lead-stages] FAILED:`, err.message);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { run, renameStages, backfillKeys, qualityCounts, normalizeStage };

/**
 * One-time reset: marks every currently-unsettled expense as settled as of now, with no email sent.
 * Very dangerous to re-run: it wipes the running balance of every employee. Dry run by default.
 *   npm run reset:expense-balances -- --confirm-destructive            dry run: counts, writes nothing
 *   npm run reset:expense-balances -- --confirm-destructive --apply    writes
 * Needs MONGODB_URI on localhost and ALLOW_DESTRUCTIVE_SCRIPTS=true (see utils/safeScript.js).
 */
const mongoose = require('mongoose');
const { assertSafeToRun } = require('../utils/safeScript');

async function run({ apply }) {
  const expenses = mongoose.connection.db.collection('expenses');
  if (!apply) return { unsettled: await expenses.countDocuments({ settledAt: null }) };
  const result = await expenses.updateMany({ settledAt: null }, { $set: { settledAt: new Date() } });
  return { matched: result.matchedCount, modified: result.modifiedCount };
}

if (require.main === module) {
  (async () => {
    const { apply } = assertSafeToRun({ scriptName: 'reset-expense-balances', destructive: true });
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(await run({ apply }));
    if (!apply) console.log('Dry run only: nothing was written. Re-run with --apply to settle these expenses.');
    await mongoose.disconnect();
  })().catch(async (err) => {
    console.error(err.message);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { run };

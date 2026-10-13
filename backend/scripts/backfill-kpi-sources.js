// One-off, idempotent: seeds the CardCompletion ledger (which the KPI metrics read) from completed cards that exist
// but have no ledger row. Safe to re-run: existing rows are left alone. Run: npm run backfill:kpi-sources
require('dotenv').config();
const mongoose = require('mongoose');
const Card = require('../models/Card');
const CardCompletion = require('../models/CardCompletion');

async function backfillCardCompletions() {
  let scanned = 0;
  let created = 0;
  let batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const res = await CardCompletion.bulkWrite(batch, { ordered: false });
    created += res.upsertedCount || 0;
    batch = [];
  };
  const cursor = Card.find({ doneAt: { $ne: null } }).select('title board assignees deadline doneAt').lean().cursor();
  for await (const card of cursor) {
    scanned += 1;
    batch.push({
      updateOne: {
        filter: { card: card._id },
        update: {
          $setOnInsert: {
            card: card._id, board: card.board || null, title: card.title, assignees: card.assignees, doneAt: card.doneAt,
            deadline: card.deadline || null,
            onTime: card.deadline ? new Date(card.doneAt).getTime() <= new Date(card.deadline).getTime() : null
          }
        },
        upsert: true
      }
    });
    if (batch.length >= 500) await flush();
  }
  await flush();
  return { scanned, created };
}

async function run() {
  const cards = await backfillCardCompletions();
  return { cards };
}

if (require.main === module) {
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(`[${new Date().toISOString()}] [backfill-kpi-sources] Connected.`);
    const { cards } = await run();
    console.log(`Done cards scanned: ${cards.scanned}, completion rows created: ${cards.created}`);
    await mongoose.disconnect();
    process.exit(0);
  })().catch(async (err) => {
    console.error(`[${new Date().toISOString()}] [backfill-kpi-sources] FAILED:`, err);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { run, backfillCardCompletions };

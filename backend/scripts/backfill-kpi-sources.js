// One-off, idempotent: seeds the data the KPI metrics read from, for work that happened before KPIs existed.
//   1. a CardCompletion row for every Done card that still exists (Done cards are deleted 10 days after completion,
//      so only the last ~10 days can be recovered)
//   2. Project.actualEndDate for completed projects that lack one (from the latest "completed" status change in the
//      project's activity log, else the project's last update)
// Safe to re-run: existing rows are left alone. Run: npm run backfill:kpi-sources
require('dotenv').config();
const mongoose = require('mongoose');
const Card = require('../models/Card');
const CardCompletion = require('../models/CardCompletion');
const Project = require('../models/Project');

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
  const cursor = Card.find({ status: 'done', doneAt: { $ne: null } }).select('title project assignees deadline doneAt').lean().cursor();
  for await (const card of cursor) {
    scanned += 1;
    batch.push({
      updateOne: {
        filter: { card: card._id },
        update: {
          $setOnInsert: {
            card: card._id, project: card.project, title: card.title, assignees: card.assignees, doneAt: card.doneAt,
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

async function backfillProjectEndDates() {
  let scanned = 0;
  let updated = 0;
  const projects = await Project.find({ status: 'completed', $or: [{ actualEndDate: null }, { actualEndDate: { $exists: false } }] }).select('activities updatedAt').lean();
  for (const p of projects) {
    scanned += 1;
    const completions = (p.activities || [])
      .filter((a) => a.type === 'status_change' && a.metadata && a.metadata.newStatus === 'completed' && a.createdAt)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const when = completions.length ? completions[0].createdAt : p.updatedAt;
    if (!when) continue;
    const res = await Project.updateOne({ _id: p._id, $or: [{ actualEndDate: null }, { actualEndDate: { $exists: false } }] }, { $set: { actualEndDate: when } });
    updated += res.modifiedCount || 0;
  }
  return { scanned, updated };
}

async function run() {
  const cards = await backfillCardCompletions();
  const projects = await backfillProjectEndDates();
  return { cards, projects };
}

if (require.main === module) {
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(`[${new Date().toISOString()}] [backfill-kpi-sources] Connected.`);
    const { cards, projects } = await run();
    console.log(`Done cards scanned: ${cards.scanned}, completion rows created: ${cards.created}`);
    console.log(`Completed projects without an end date: ${projects.scanned}, end dates set: ${projects.updated}`);
    await mongoose.disconnect();
    process.exit(0);
  })().catch(async (err) => {
    console.error(`[${new Date().toISOString()}] [backfill-kpi-sources] FAILED:`, err);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { run, backfillCardCompletions, backfillProjectEndDates };

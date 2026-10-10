// Lead categories + email activity migration. Safe to run any number of times; it never changes a lead.
//
//   node scripts/migrate-lead-categories.js
//
// What it does:
//   1. Builds the new indexes (lead category, contact email history, provider message id, scheduled-audience lookups).
//   2. Reports how many existing leads have no category.
//
// What it deliberately does NOT do: assign categories. Nothing stored on a lead (source, tags, services, notes)
// says reliably whether it belongs to Custom Development or General Marketing, so guessing would put people on
// the wrong mailing list. Leads without a category stay as they are ("Needs categorization" in the UI, excluded
// from category-based "Select all" in Broadcasts) until someone assigns one: Leads page -> filter "Needs
// categorization" -> select -> "Assign category".
require('dotenv').config();
const mongoose = require('mongoose');
const Lead = require('../models/Lead');
const Broadcast = require('../models/Broadcast');
const BroadcastDelivery = require('../models/BroadcastDelivery');
const { LEAD_CATEGORIES } = require('../utils/leadCategories');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Building indexes…');
  await Promise.all([Lead.syncIndexes(), Broadcast.syncIndexes(), BroadcastDelivery.syncIndexes()]);

  const total = await Lead.countDocuments({});
  const active = await Lead.countDocuments({ isActive: true });
  const groups = await Lead.aggregate([{ $match: { isActive: true } }, { $group: { _id: '$category', n: { $sum: 1 } } }]);
  const by = Object.fromEntries(LEAD_CATEGORIES.map((c) => [c, 0]));
  let uncategorized = 0;
  for (const g of groups) { if (LEAD_CATEGORIES.includes(g._id)) by[g._id] = g.n; else uncategorized += g.n; }

  console.log(`Leads: ${total} total, ${active} active`);
  console.log(`  custom_development: ${by.custom_development}`);
  console.log(`  general_marketing:  ${by.general_marketing}`);
  console.log(`  needs categorization: ${uncategorized}${uncategorized ? '  <- assign these in the CRM (Leads -> Needs categorization)' : ''}`);

  const sent = await BroadcastDelivery.countDocuments({ status: 'sent' });
  const linked = await BroadcastDelivery.countDocuments({ status: 'sent', $or: [{ lead: { $exists: true } }, { investor: { $exists: true } }] });
  console.log(`Email history: ${sent} sent deliveries on record, ${linked} linked to a Lead/Investor (shown on their record).`);
  console.log('Deliveries from before delivery tracking show as "Sent" (accepted); no delivery confirmation is invented.');
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('FAILED:', err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

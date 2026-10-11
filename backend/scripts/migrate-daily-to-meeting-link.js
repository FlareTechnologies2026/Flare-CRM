// One-off: rename the Meeting fields dailyRoomUrl -> meetingLink and dailyRoomName -> meetingRoomName.
// Existing meetings keep their old Daily.co link (it still works until that room expires); new ones get Jitsi links.
// Safe to re-run (matches nothing once migrated). Run: node scripts/migrate-daily-to-meeting-link.js
require('dotenv').config();
const mongoose = require('mongoose');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  // Raw collection update: the Meeting schema no longer knows the old field names.
  const result = await mongoose.connection.collection('meetings')
    .updateMany({ dailyRoomUrl: { $exists: true } }, { $rename: { dailyRoomUrl: 'meetingLink', dailyRoomName: 'meetingRoomName' } });
  console.log(`Migrated ${result.modifiedCount} meeting(s) to meetingLink / meetingRoomName`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});

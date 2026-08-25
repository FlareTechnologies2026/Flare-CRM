const cron = require('node-cron');
const Card = require('../models/Card');

const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;

async function expireDoneCards() {
  const cutoff = new Date(Date.now() - TEN_DAYS_MS);
  const result = await Card.deleteMany({ status: 'done', doneAt: { $lte: cutoff } });
  if (result.deletedCount > 0) {
    console.log(`[expireDoneCards] Deleted ${result.deletedCount} Done card(s) past 10 days`);
  }
}

function startDoneCardExpirationJob() {
  // Runs once daily at 02:00 server time
  cron.schedule('0 2 * * *', expireDoneCards);
}

module.exports = { startDoneCardExpirationJob, expireDoneCards };

const Card = require('../models/Card');
const Board = require('../models/Board');
const { archiveCard } = require('../services/boards/cards');

const DEFAULT_DAYS = 10;

// Completed cards are archived (hidden, restorable, still searchable in Archived items) rather than deleted.
async function archiveDoneCards({ days = Number(process.env.DONE_CARD_ARCHIVE_DAYS) || DEFAULT_DAYS, now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const cards = await Card.find({ doneAt: { $ne: null, $lte: cutoff }, archivedAt: null });
  let archived = 0;
  for (const card of cards) {
    const board = await Board.findById(card.board);
    if (!board) continue;
    await archiveCard({ user: null, card, board, auto: true });
    archived += 1;
  }
  if (archived > 0) {
    console.log(`[archiveDoneCards] Archived ${archived} completed card(s) older than ${days} days`);
  }
  return { archived };
}

module.exports = { archiveDoneCards };

const crypto = require('crypto');
const mongoose = require('mongoose');

const { Schema } = mongoose;

// Ledger of cards reaching Done, in CRM Boards and on linked Trello boards (source). Cards can be reopened, archived or deleted, so
// KPI history can't be computed from Card alone. `card` deliberately has no ref integrity: the row outlives the card.
const cardCompletionSchema = new Schema({
  card: { type: Schema.Types.ObjectId, required: true, unique: true },
  board: { type: Schema.Types.ObjectId, ref: 'Board', default: null },
  title: { type: String },
  assignees: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  doneAt: { type: Date, required: true },
  deadline: { type: Date, default: null },
  onTime: { type: Boolean, default: null }, // null when the card had no deadline
  source: { type: String, enum: ['crm', 'trello'], default: 'crm' },
  // The client of a Trello board at the time of completion. CRM rows leave it null: they find the client by board.
  client: { type: Schema.Types.ObjectId, ref: 'Client', default: null },
  // Only on Trello rows. memberIds keeps the raw Trello ids so a member mapped later can still be credited.
  trello: {
    cardId: { type: String },
    boardId: { type: String },
    boardName: { type: String },
    url: { type: String },
    memberIds: { type: [String], default: undefined },
    backfilled: { type: Boolean } // doneAt is an estimate: Trello had no record of the exact moment
  }
}, { timestamps: true });

cardCompletionSchema.index({ assignees: 1, doneAt: 1 });
cardCompletionSchema.index({ board: 1, doneAt: 1 });
cardCompletionSchema.index({ client: 1, doneAt: 1 });
cardCompletionSchema.index({ 'trello.cardId': 1 }, { unique: true, sparse: true });

// Idempotent write used by the card controller and the backfill script.
cardCompletionSchema.statics.record = function record(card, doneAt) {
  const done = doneAt || card.doneAt || new Date();
  const deadline = card.deadline || null;
  return this.updateOne(
    { card: card._id },
    {
      $setOnInsert: {
        card: card._id,
        board: card.board || null,
        title: card.title,
        assignees: card.assignees,
        doneAt: done,
        deadline,
        onTime: deadline ? done.getTime() <= new Date(deadline).getTime() : null
      }
    },
    { upsert: true }
  );
};

// `card` is unique and required, so a Trello card gets its own stable id. Hashed, so it can't match a CRM card's id.
const trelloCardKey = (trelloCardId) =>
  new mongoose.Types.ObjectId(crypto.createHash('sha1').update(`trello:${trelloCardId}`).digest('hex').slice(0, 24));

// Idempotent, like record(). Returns true only when a new row was written.
cardCompletionSchema.statics.recordTrello = async function recordTrello({ cardId, boardId, boardName, url, title, memberIds, assignees, client, doneAt, deadline, backfilled }) {
  const due = deadline ? new Date(deadline) : null;
  const card = trelloCardKey(cardId);
  try {
    const res = await this.updateOne(
      { card },
      {
        $setOnInsert: {
          card, board: null, title, assignees, doneAt, deadline: due,
          onTime: due ? doneAt.getTime() <= due.getTime() : null,
          source: 'trello', client: client || null,
          trello: { cardId, boardId, boardName, url, memberIds, backfilled: Boolean(backfilled) }
        }
      },
      { upsert: true }
    );
    return res.upsertedCount === 1;
  } catch (err) {
    if (err && err.code === 11000) return false; // another event recorded it at the same moment
    throw err;
  }
};

module.exports = mongoose.model('CardCompletion', cardCompletionSchema);

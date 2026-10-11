const mongoose = require('mongoose');

const { Schema } = mongoose;

// Append-only ledger of cards reaching Done. Done cards are hard-deleted 10 days later (jobs/expireDoneCards.js), so
// KPI history can't be computed from Card alone. `card` deliberately has no ref integrity: the row outlives the card.
const cardCompletionSchema = new Schema({
  card: { type: Schema.Types.ObjectId, required: true, unique: true },
  project: { type: Schema.Types.ObjectId, ref: 'Project' },
  title: { type: String },
  assignees: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  doneAt: { type: Date, required: true },
  deadline: { type: Date, default: null },
  onTime: { type: Boolean, default: null } // null when the card had no deadline
}, { timestamps: true });

cardCompletionSchema.index({ assignees: 1, doneAt: 1 });

// Idempotent write used by the card controller and the backfill script.
cardCompletionSchema.statics.record = function record(card, doneAt) {
  const done = doneAt || card.doneAt || new Date();
  const deadline = card.deadline || null;
  return this.updateOne(
    { card: card._id },
    {
      $setOnInsert: {
        card: card._id,
        project: card.project,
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

module.exports = mongoose.model('CardCompletion', cardCompletionSchema);

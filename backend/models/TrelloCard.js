const mongoose = require('mongoose');

const { Schema } = mongoose;

// A mirror of the cards on linked Trello boards, used to count open and overdue work. Rebuilt by the sync, so rows may
// be removed; the history that counts is in CardCompletion.
const trelloCardSchema = new Schema({
  trelloCardId: { type: String, required: true, unique: true },
  link: { type: Schema.Types.ObjectId, ref: 'TrelloBoardLink', required: true },
  client: { type: Schema.Types.ObjectId, ref: 'Client', default: null },
  name: { type: String },
  url: { type: String },
  due: { type: Date, default: null },
  dueComplete: { type: Boolean, default: false },
  idList: { type: String },
  closed: { type: Boolean, default: false },     // archived card, or its board is closed
  listClosed: { type: Boolean, default: false }, // on an archived list
  // In the Done list or ticked complete. Stays true when only the board's Done-list setting changes, so that changing
  // the setting never reopens finished work.
  done: { type: Boolean, default: false },
  memberIds: [{ type: String }],
  assignees: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  syncedAt: { type: Date, required: true }
}, { timestamps: true });

trelloCardSchema.index({ assignees: 1, done: 1, due: 1 });
trelloCardSchema.index({ link: 1 });
trelloCardSchema.index({ client: 1 });
trelloCardSchema.index({ memberIds: 1 });

module.exports = mongoose.model('TrelloCard', trelloCardSchema);

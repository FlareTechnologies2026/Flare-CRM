const mongoose = require('mongoose');

const { Schema } = mongoose;

// A Trello board whose cards are synced into the CRM (services/trello/sync.js). Unlinking sets active to false.
const trelloBoardLinkSchema = new Schema({
  trelloBoardId: { type: String, required: true, unique: true },
  name: { type: String },
  url: { type: String },
  doneListId: { type: String, required: true },
  doneListName: { type: String },
  // Set when the whole board is one client's work. Copied onto each completion when it is recorded.
  client: { type: Schema.Types.ObjectId, ref: 'Client', default: null },
  // Work finished before this moment is never counted.
  trackedSince: { type: Date, required: true },
  webhookId: { type: String, default: null },
  webhookActive: { type: Boolean, default: false },
  active: { type: Boolean, default: false },
  lastEventAt: { type: Date, default: null },
  lastSyncAt: { type: Date, default: null },
  lastSyncError: { type: String, default: null }, // a short message, never a token or a URL
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

trelloBoardLinkSchema.index({ active: 1, client: 1 });

module.exports = mongoose.model('TrelloBoardLink', trelloBoardLinkSchema);

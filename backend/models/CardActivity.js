const mongoose = require('mongoose');

const { Schema } = mongoose;

const ACTIVITY_TYPES = [
  'card_created', 'card_moved', 'card_completed', 'card_reopened', 'card_archived', 'card_restored', 'card_renamed',
  'due_changed', 'members_added', 'members_removed', 'labels_changed', 'checklist_item_completed', 'link_added',
  'list_created', 'list_renamed', 'list_archived', 'list_restored',
  'board_created', 'board_archived', 'board_restored', 'member_added_to_board', 'member_removed_from_board'
];

// Append-only, user-facing history. Security-relevant events also go to AuditLog.
const cardActivitySchema = new Schema({
  board: { type: Schema.Types.ObjectId, ref: 'Board', required: true },
  card: { type: Schema.Types.ObjectId, ref: 'Card', default: null },
  actor: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // null for automatic events
  type: { type: String, enum: ACTIVITY_TYPES, required: true },
  data: { type: Schema.Types.Mixed }
}, { timestamps: { createdAt: true, updatedAt: false } });

cardActivitySchema.index({ card: 1, createdAt: -1 });
cardActivitySchema.index({ board: 1, createdAt: -1 });

module.exports = mongoose.model('CardActivity', cardActivitySchema);
module.exports.ACTIVITY_TYPES = ACTIVITY_TYPES;

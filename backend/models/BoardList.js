const mongoose = require('mongoose');

const { Schema } = mongoose;

// Named BoardList (collection "boardlists") to avoid the generic name "List".
const boardListSchema = new Schema({
  board: { type: Schema.Types.ObjectId, ref: 'Board', required: true },
  name: { type: String, required: [true, 'List name is required'], trim: true, maxlength: [80, 'List name cannot exceed 80 characters'] },
  position: { type: Number, required: true },
  completesCards: { type: Boolean, default: false }, // moving a card here marks it complete
  requireDueDate: { type: Boolean, default: false }, // a card cannot enter without a due date
  archivedAt: { type: Date, default: null },
  archivedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

boardListSchema.index({ board: 1, archivedAt: 1, position: 1 });

module.exports = mongoose.model('BoardList', boardListSchema);

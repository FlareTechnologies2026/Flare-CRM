const mongoose = require('mongoose');

const { Schema } = mongoose;

const cardCommentSchema = new Schema({
  card: { type: Schema.Types.ObjectId, ref: 'Card', required: true },
  board: { type: Schema.Types.ObjectId, ref: 'Board', required: true, index: true },
  author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  body: { type: String, required: true, trim: true, maxlength: [5000, 'A comment cannot exceed 5000 characters'] },
  editedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null } // soft delete: rendered as "Comment deleted"
}, { timestamps: true });

cardCommentSchema.index({ card: 1, createdAt: -1 });

module.exports = mongoose.model('CardComment', cardCommentSchema);

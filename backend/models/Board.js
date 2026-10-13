const mongoose = require('mongoose');

const { Schema } = mongoose;

// Keep in sync with frontend/src/components/boards/palette.js
const LABEL_COLORS = [
  'green', 'yellow', 'orange', 'red', 'purple', 'blue', 'teal', 'slate',
  'dark_green', 'dark_yellow', 'dark_orange', 'dark_red', 'dark_purple', 'dark_blue', 'dark_teal', 'dark_slate'
];
const BOARD_COLORS = ['orange', 'red', 'purple', 'blue', 'teal', 'green', 'slate', 'dark_blue'];

const memberSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['admin', 'member'], default: 'member' },
  addedAt: { type: Date, default: Date.now },
  addedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { _id: false });

const labelSchema = new Schema({
  name: { type: String, trim: true, maxlength: 40, default: '' },
  color: { type: String, enum: LABEL_COLORS, default: 'slate' }
});

const boardSchema = new Schema({
  name: { type: String, required: [true, 'Board name is required'], trim: true, maxlength: [120, 'Board name cannot exceed 120 characters'] },
  description: { type: String, trim: true, maxlength: [2000, 'Description cannot exceed 2000 characters'], default: '' },
  client: { type: Schema.Types.ObjectId, ref: 'Client', default: null },
  color: { type: String, enum: BOARD_COLORS, default: 'orange' },
  members: { type: [memberSchema], default: [] },
  labels: {
    type: [labelSchema],
    default: [],
    validate: [(v) => v.length <= 30, 'A board can have at most 30 labels']
  },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  archivedAt: { type: Date, default: null },
  archivedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  // Set only by scripts/migrate-projects-to-boards.js
  legacyProject: { type: Schema.Types.ObjectId },
  legacy: { type: Schema.Types.Mixed }
}, { timestamps: true });

boardSchema.index({ archivedAt: 1, name: 1 });
boardSchema.index({ 'members.user': 1 });
boardSchema.index({ client: 1 });
boardSchema.index({ legacyProject: 1 }, { unique: true, sparse: true });

boardSchema.methods.memberRole = function memberRole(userId) {
  const id = String(userId);
  const m = this.members.find((x) => String(x.user._id || x.user) === id);
  return m ? m.role : null;
};

module.exports = mongoose.model('Board', boardSchema);
module.exports.LABEL_COLORS = LABEL_COLORS;
module.exports.BOARD_COLORS = BOARD_COLORS;

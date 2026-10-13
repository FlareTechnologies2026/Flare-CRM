const mongoose = require('mongoose');

const { Schema } = mongoose;

const checklistItemSchema = new Schema({
  text: { type: String, required: true, trim: true, maxlength: 500 },
  done: { type: Boolean, default: false },
  doneAt: { type: Date, default: null },
  doneBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  position: { type: Number, default: 0 }
});

const checklistSchema = new Schema({
  title: { type: String, trim: true, maxlength: 120, default: 'Checklist' },
  position: { type: Number, default: 0 },
  items: {
    type: [checklistItemSchema],
    default: [],
    validate: [(v) => v.length <= 100, 'A checklist can have at most 100 items']
  }
});

const linkSchema = new Schema({
  url: { type: String, required: true, trim: true, maxlength: 2000, match: [/^https?:\/\//i, 'Links must start with http:// or https://'] },
  title: { type: String, trim: true, maxlength: 200, default: '' },
  addedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  addedAt: { type: Date, default: Date.now }
});

const cardSchema = new Schema({
  board: { type: Schema.Types.ObjectId, ref: 'Board' },
  list: { type: Schema.Types.ObjectId, ref: 'BoardList' },
  position: { type: Number },
  title: {
    type: String,
    required: [true, 'Card title is required'],
    trim: true,
    maxlength: [512, 'Card title cannot exceed 512 characters']
  },
  description: {
    type: String,
    trim: true,
    maxlength: [10000, 'Description cannot exceed 10,000 characters']
  },
  assignees: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  labels: [{ type: Schema.Types.ObjectId }], // ids from board.labels
  startDate: { type: Date, default: null },
  deadline: { type: Date, default: null }, // shown as "Due date"
  doneAt: { type: Date, default: null }, // the completion flag (null = open)
  completedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  checklists: {
    type: [checklistSchema],
    default: [],
    validate: [(v) => v.length <= 10, 'A card can have at most 10 checklists']
  },
  links: {
    type: [linkSchema],
    default: [],
    validate: [(v) => v.length <= 20, 'A card can have at most 20 links']
  },
  recurrence: {
    type: {
      type: String,
      enum: ['none', 'daily', 'weekly', 'monthly'],
      default: 'none'
    },
    daysOfWeek: [{ type: Number, min: 0, max: 6 }],
    dayOfMonth: { type: Number, min: 1, max: 31 }
  },
  // Stable id shared by every occurrence in a recurring series (not a ref)
  recurrenceSeriesId: { type: Schema.Types.ObjectId },
  // The card spawned when this one was first completed; stops a reopen + re-complete from spawning a duplicate
  nextOccurrence: { type: Schema.Types.ObjectId },
  commentCount: { type: Number, default: 0 },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  archivedAt: { type: Date, default: null },
  archivedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

  // Legacy (pre-Boards) fields: optional now, removed by scripts/cleanup-legacy-projects.js
  project: { type: Schema.Types.ObjectId, ref: 'Project' },
  status: { type: String, enum: ['todo', 'in_progress', 'done'] },
  fileLink: { type: String, trim: true },
  legacy: { type: Schema.Types.Mixed } // { project, status } set by the migration
}, {
  timestamps: true
});

cardSchema.index({ board: 1, list: 1, archivedAt: 1, position: 1 });
cardSchema.index({ assignees: 1, doneAt: 1, archivedAt: 1 });
cardSchema.index({ board: 1, deadline: 1 });
cardSchema.index({ recurrenceSeriesId: 1 });
cardSchema.index({ project: 1, status: 1 }); // legacy, used by the migration

module.exports = mongoose.model('Card', cardSchema);

const mongoose = require('mongoose');

const cardSchema = new mongoose.Schema({
  title: {
    type: String,
    required: [true, 'Card title is required'],
    trim: true
  },
  description: {
    type: String,
    trim: true,
    maxlength: [500, 'Description cannot exceed 500 characters']
  },
  fileLink: {
    type: String,
    trim: true,
    default: ''
  },
  project: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    required: true
  },
  status: {
    type: String,
    enum: ['todo', 'in_progress', 'done'],
    default: 'todo'
  },
  deadline: {
    type: Date
  },
  doneAt: {
    type: Date,
    default: null
  },
  assignees: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  recurrence: {
    type: {
      type: String,
      enum: ['none', 'daily', 'weekly', 'monthly'],
      default: 'none'
    },
    daysOfWeek: [{
      type: Number,
      min: 0,
      max: 6
    }],
    dayOfMonth: {
      type: Number,
      min: 1,
      max: 31
    }
  },
  // Stable id shared by every occurrence in a recurring series (not a ref)
  recurrenceSeriesId: {
    type: mongoose.Schema.Types.ObjectId
  }
}, {
  timestamps: true
});

cardSchema.index({ project: 1, status: 1 });
cardSchema.index({ assignees: 1 });
cardSchema.index({ recurrenceSeriesId: 1 });

module.exports = mongoose.model('Card', cardSchema);

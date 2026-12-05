const mongoose = require('mongoose');

const { Schema } = mongoose;

// A goal check-in: how the goal is going in the owner's words (on track / caution / off track) and why.
const goalCheckInSchema = new Schema({
  goal: { type: Schema.Types.ObjectId, ref: 'Goal', required: true },
  author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['on_track', 'caution', 'off_track'], required: true },
  note: { type: String, required: true, trim: true, maxlength: 2000 }
}, { timestamps: true });

goalCheckInSchema.index({ goal: 1, createdAt: -1 });

module.exports = mongoose.model('GoalCheckIn', goalCheckInSchema);

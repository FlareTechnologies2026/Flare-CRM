const mongoose = require('mongoose');

const leaveSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Leave must belong to a user']
  },
  leaveType: {
    type: String,
    enum: ['monthly_paid', 'longer'],
    required: [true, 'Please select a leave type']
  },
  startDate: { type: Date, required: [true, 'Please provide a start date'] },
  endDate:   { type: Date, required: [true, 'Please provide an end date'] },
  // Business days (Sundays excluded), inclusive. Computed server-side at
  // create time; never trusted from the client.
  days: { type: Number, required: true, min: [1, 'A leave must be at least 1 day'] },
  reason: {
    type: String,
    required: [true, 'Please provide a reason'],
    trim: true,
    maxlength: [500, 'Reason cannot be more than 500 characters']
  },
  status: {
    type: String,
    enum: ['Pending', 'Approved', 'Rejected', 'Expired'],
    default: 'Pending'
  },
  adminComments: { type: String, trim: true, maxlength: 500 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: { type: Date },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

leaveSchema.index({ user: 1, status: 1 });
leaveSchema.index({ leaveType: 1, status: 1, startDate: 1 });

module.exports = mongoose.model('Leave', leaveSchema);

const mongoose = require('mongoose');

// One entry per thing that happened to a leave. Written only by services/leaves.js ($push); no route accepts it.
const HISTORY_ACTIONS = ['submitted', 'approved', 'rejected', 'cancelled', 'admin_cancelled', 'expired', 'deleted'];
const historySchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // absent for the system (expiry)
  action: { type: String, enum: HISTORY_ACTIONS, required: true },
  fromStatus: { type: String },
  toStatus: { type: String },
  comment: { type: String, maxlength: 500 }
}, { _id: false });

const leaveSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Leave must belong to a user']
  },
  // Stored values never change: monthly_paid is shown as "Regular leave", longer as "Longer leave".
  leaveType: {
    type: String,
    enum: ['monthly_paid', 'longer'],
    required: [true, 'Please select a leave type']
  },
  // The IST calendar date at 00:00:00Z (see utils/istDate keyToStoredDate).
  startDate: { type: Date, required: [true, 'Please provide a start date'] },
  endDate:   { type: Date, required: [true, 'Please provide an end date'] },
  // Working days (Sundays excluded), inclusive. Computed server-side; never trusted from the client.
  days: { type: Number, required: true, min: [1, 'A leave must be at least 1 day'] },
  // Working days per IST month, for the allowance. Absent on legacy rows, which count entirely in the start date's month.
  monthDays: { type: [{ _id: false, month: { type: String, match: /^\d{4}-\d{2}$/ }, days: { type: Number, min: 1 } }], default: undefined },
  reason: {
    type: String,
    required: [true, 'Please provide a reason'],
    trim: true,
    maxlength: [500, 'Reason cannot be more than 500 characters']
  },
  status: {
    type: String,
    enum: ['Pending', 'Approved', 'Rejected', 'Expired', 'Cancelled'],
    default: 'Pending'
  },
  // Added with the leave bank; all absent on older rows. Before the category rules start month (LeavePolicy) `category` is a label
  // only. From then on 'sick' is charged to that month's paid sick balance and 'unpaid' to nothing; 'paid' only ever appears on
  // older rows (shown as "Paid leave (before the new policy)").
  category: { type: String, enum: ['sick', 'paid', 'unpaid'] },
  reasonCategory: { type: String, enum: ['serious_health', 'emergency', 'personal_planned', 'other'] },
  // True only for longer leave created while the bank was active; older longer leave stays free of charge.
  chargedToBank: { type: Boolean, default: false },
  // Snapshots taken at submission (never recomputed): did a working day fall in the 25th-5th window, and was proof required.
  monthEndWindow: { type: Boolean },
  documentationRequired: { type: Boolean },
  documents: {
    type: [{
      kind: { type: String, enum: ['medical', 'emergency', 'other'], required: true },
      file: {
        driver: { type: String, required: true },
        key: { type: String, required: true },
        filename: { type: String, required: true },
        contentType: { type: String, required: true },
        size: { type: Number, required: true },
        sha256: { type: String, required: true }
      },
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      uploadedAt: { type: Date, default: Date.now }
    }],
    default: undefined
  },
  adminComments: { type: String, trim: true, maxlength: 500 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: { type: Date },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  cancelledAt: { type: Date },
  cancelReason: { type: String, trim: true, maxlength: 500 },
  isActive: { type: Boolean, default: true },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  deletedAt: { type: Date },
  deleteReason: { type: String, trim: true, maxlength: 500 },
  history: { type: [historySchema], default: undefined }
}, { timestamps: true });

leaveSchema.index({ user: 1, status: 1 });
leaveSchema.index({ leaveType: 1, status: 1, startDate: 1 });
leaveSchema.index({ user: 1, isActive: 1, startDate: 1, endDate: 1 });
leaveSchema.index({ status: 1, isActive: 1, createdAt: 1 });

const Leave = mongoose.model('Leave', leaveSchema);
Leave.HISTORY_ACTIONS = HISTORY_ACTIONS;
module.exports = Leave;

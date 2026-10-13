const mongoose = require('mongoose');

const { Schema } = mongoose;

// A standalone meeting. It may optionally reference a lead / investor / client / project, but is owned by none of them.
const internalParticipantSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  name: { type: String, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true }
}, { _id: false });

const externalParticipantSchema = new Schema({
  sourceType: { type: String, enum: ['lead', 'investor', 'client_contact', 'manual'], required: true },
  lead: { type: Schema.Types.ObjectId, ref: 'Lead' },
  investor: { type: Schema.Types.ObjectId, ref: 'Investor' },
  client: { type: Schema.Types.ObjectId, ref: 'Client' },
  // _id of the contact inside Client.contacts[] (a nested subdocument, so it needs its parent `client` too)
  contact: { type: Schema.Types.ObjectId },
  name: { type: String, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true }
}, { _id: false });

const meetingSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  // The local calendar day the meeting starts on, in `timezone` (derived from startTime)
  date: { type: Date, required: true },
  startTime: { type: Date, required: true },
  endTime: { type: Date, required: true },
  timezone: { type: String, required: true }, // IANA, e.g. "Asia/Kolkata"

  meetingLink: { type: String },
  meetingRoomName: { type: String }, // Jitsi room name (the last part of the link)

  internalParticipants: { type: [internalParticipantSchema], default: [] },
  externalParticipants: { type: [externalParticipantSchema], default: [] },

  // Optional links, used for filtering and for logging the meeting on the linked record's own timeline
  lead: { type: Schema.Types.ObjectId, ref: 'Lead' },
  investor: { type: Schema.Types.ObjectId, ref: 'Investor' },
  client: { type: Schema.Types.ObjectId, ref: 'Client' },
  project: { type: Schema.Types.ObjectId, ref: 'Project' },
  board: { type: Schema.Types.ObjectId, ref: 'Board' },

  // Did each invite email go out? (A failed invite never fails the meeting itself.)
  invites: {
    type: [{ _id: false, email: String, status: { type: String, enum: ['sent', 'failed'] }, error: { type: String, maxlength: 300 } }],
    default: []
  },

  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  // iCalendar SEQUENCE: 0 on the first invite, +1 on every reschedule/cancel so calendar apps replace the right event
  sequence: { type: Number, default: 0 },
  status: { type: String, enum: ['scheduled', 'cancelled'], default: 'scheduled' },
  cancelledAt: { type: Date },
  cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

meetingSchema.index({ status: 1, startTime: 1 });

module.exports = mongoose.model('Meeting', meetingSchema);

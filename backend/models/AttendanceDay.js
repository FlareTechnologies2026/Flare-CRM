const mongoose = require('mongoose');

const MODES = ['office', 'remote', 'wfh'];
const FLAGS = ['OUTSIDE_GEOFENCE', 'LOW_ACCURACY', 'NO_LOCATION'];
const HISTORY_ACTIONS = ['checked_in', 'checked_out', 'auto_checked_out', 'note_added', 'corrected'];
const PRESENCE_STATUSES = ['available', 'away', 'on_call', 'in_meeting', 'do_not_disturb'];

// One check-in or check-out. `at` is the server clock, or the approved time when `corrected`. Coordinates are rounded to 5 decimals (about 1 m).
const punchSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  verified: { type: Boolean, required: true },
  flags: { type: [{ type: String, enum: FLAGS }], default: [] },
  lat: { type: Number },
  lng: { type: Number },
  accuracy: { type: Number },
  distanceMeters: { type: Number }, // office punches only
  ipMatched: { type: Boolean }, // old punches only, from the removed office network check
  auto: { type: Boolean }, // the check-out stored at the end of the working day for someone who did not check out
  note: { type: String, trim: true, maxlength: 200 },
  corrected: { type: Boolean } // set by an approved correction request; such a punch has no location
}, { _id: false });

// A punch as it was before a correction, without its coordinates
const replacedPunchSchema = new mongoose.Schema({
  at: { type: Date }, verified: { type: Boolean }, flags: { type: [String], default: undefined },
  distanceMeters: { type: Number }, ipMatched: { type: Boolean }, note: { type: String }, corrected: { type: Boolean }, auto: { type: Boolean }
}, { _id: false });

// Written only by the attendance services; no route accepts it. Never holds coordinates.
const historySchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  action: { type: String, enum: HISTORY_ACTIONS, required: true },
  // Corrections only: the request, and the original punches
  request: { type: mongoose.Schema.Types.ObjectId, ref: 'AttendanceRequest' },
  before: { type: new mongoose.Schema({ checkIn: { type: replacedPunchSchema }, checkOut: { type: replacedPunchSchema } }, { _id: false }), default: undefined }
}, { _id: false });

// The status a person last chose while checked in. It is overwritten each time: no history of statuses is kept.
const presenceSchema = new mongoose.Schema({
  status: { type: String, enum: PRESENCE_STATUSES, required: true },
  since: { type: Date, required: true },
  until: { type: Date }, // ignored from this time on
  note: { type: String, trim: true, maxlength: 80 }
}, { _id: false });

// One document per person per IST calendar date. The day's status (present, late...) is derived when read, never stored.
const attendanceDaySchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  mode: { type: String, enum: MODES, required: true }, // fixed at check-in
  checkIn: { type: punchSchema, default: undefined },
  checkOut: { type: punchSchema, default: undefined },
  corrected: { type: Boolean, default: false },
  presence: { type: presenceSchema, default: undefined },
  history: { type: [historySchema], default: undefined }
}, { timestamps: true });

attendanceDaySchema.index({ user: 1, date: 1 }, { unique: true });
attendanceDaySchema.index({ date: 1 });

const AttendanceDay = mongoose.model('AttendanceDay', attendanceDaySchema);
AttendanceDay.MODES = MODES;
AttendanceDay.FLAGS = FLAGS;
AttendanceDay.PRESENCE_STATUSES = PRESENCE_STATUSES;
module.exports = AttendanceDay;

const mongoose = require('mongoose');

// The single attendance policy document (_id 'default'). Only the superadmin-only policy route writes it; every field is
// optional because services/attendance.js falls back to its code defaults. While startDate is unset the feature is off.
const attendancePolicySchema = new mongoose.Schema({
  _id: { type: String },
  startDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ }, // IST date key
  office: {
    type: new mongoose.Schema({ name: { type: String, trim: true, maxlength: 100 }, lat: { type: Number }, lng: { type: Number } }, { _id: false }),
    default: undefined
  },
  radiusMeters: { type: Number },
  maxAccuracyMeters: { type: Number },
  workStart: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ }, // HH:MM, IST
  workEnd: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  graceMinutes: { type: Number },
  correctionWindowDays: { type: Number }, // how far back a correction can be requested
  dailyCapMinutes: { type: Number }, // the most one day counts
  autoCheckOutFrom: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ }, // set by the first scheduled run; earlier days are never closed
  // How long raw coordinates are meant to be kept. Nothing acts on this yet: the cleanup is a later phase and needs approval.
  locationRetentionDays: { type: Number },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('AttendancePolicy', attendancePolicySchema);

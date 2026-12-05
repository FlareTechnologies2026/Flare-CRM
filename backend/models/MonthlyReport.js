const mongoose = require('mongoose');

const { Schema } = mongoose;

// One monthly report: an employee's progress report or a client's work report for one IST calendar month. `data` is a
// frozen snapshot of what the report says (built once by services/monthlyReports), so the PDF reads the same however
// often it is downloaded and whatever changes later. The PDF itself is rendered from `data` on demand, never stored.
//
// Employee reports are emailed to the employee by the monthly job: pending -> sending -> sent | failed (retried), or
// skipped when the person is inactive or has no email. Client reports wait as a draft until someone with
// `reports.send` reviews and sends them to the client's primary contact: draft -> sending -> sent | failed.
const monthlyReportSchema = new Schema({
  kind: { type: String, enum: ['employee', 'client'], required: true },
  monthKey: { type: String, required: true },          // '2026-11'
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },            // exclusive
  user: { type: Schema.Types.ObjectId, ref: 'User', default: null },     // employee reports
  client: { type: Schema.Types.ObjectId, ref: 'Client', default: null }, // client reports
  subjectName: { type: String, required: true },        // snapshot: the person or client, as named when generated
  data: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['pending', 'sending', 'sent', 'failed', 'skipped', 'draft'], required: true },
  recipient: { type: String, default: null },           // the address it was (or will be) sent to
  attempts: { type: Number, default: 0 },
  claimedAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  sentBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // null = the monthly job
  error: { type: String, maxlength: 300, default: null }, // the provider's message; never personal data
  generatedAt: { type: Date, required: true }
}, { timestamps: true, minimize: false });

monthlyReportSchema.index({ kind: 1, monthKey: 1, user: 1, client: 1 }, { unique: true });
monthlyReportSchema.index({ monthKey: 1, kind: 1, status: 1 });
monthlyReportSchema.index({ user: 1, kind: 1, monthKey: -1 });

module.exports = mongoose.model('MonthlyReport', monthlyReportSchema);

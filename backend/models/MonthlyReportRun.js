const mongoose = require('mongoose');

// One row per month the monthly job has handled (freeze the leaderboard, raise review flags, generate the reports,
// email the employee reports). The unique key makes a repeated or overlapping run safe: a run must claim the row
// (insert, or retake a failed / stale one) before it works, and a done row is never retaken. Modelled on ExpenseReportRun.
const monthlyReportRunSchema = new mongoose.Schema({
  monthKey: { type: String, required: true, unique: true },
  status: { type: String, enum: ['running', 'done', 'failed'], required: true },
  attempts: { type: Number, default: 0 },
  claimedAt: { type: Date, default: Date.now },
  finishedAt: { type: Date },
  counts: {
    ranked: { type: Number, default: 0 },
    flagsCreated: { type: Number, default: 0 },
    employeeReports: { type: Number, default: 0 },
    clientReports: { type: Number, default: 0 },
    emailed: { type: Number, default: 0 },
    emailFailed: { type: Number, default: 0 }
  },
  error: { type: String, maxlength: 300 } // never personal data
}, { timestamps: true });

module.exports = mongoose.model('MonthlyReportRun', monthlyReportRunSchema);

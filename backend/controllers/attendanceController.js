// Thin handlers for /api/attendance. The rules live in services/attendance.js and utils/attendanceRules.js.
const AuditLog = require('../models/AuditLog');
const { asyncHandler } = require('../middleware/errorHandler');
const attendance = require('../services/attendance');
const requests = require('../services/attendanceRequests');
const emails = require('../services/attendanceEmails');
const reports = require('../services/attendanceReports');
const { isWfhSaturday } = require('../services/attendanceWfh');
const { countOldLocations } = require('../services/attendanceRetention');
const { locationCleanupEnabled } = require('../utils/featureFlags');

// No IP address, unlike other modules: attendance logs hold ids and outcomes only.
const audit = (req, action, entityId, description, extra = {}) => AuditLog.log({ user: req.user._id, action, entity: 'attendance', entityId, description, ...extra });

const locationOf = ({ lat, lng, accuracy }) => (lat === undefined ? null : { lat, lng, accuracy });
const outcome = (punch) => (punch.verified ? 'verified' : `flagged: ${punch.flags.join(', ')}`);

// @route   GET /api/attendance/today
const getToday = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await attendance.getToday({ user: req.user }) });
});

// @route   GET /api/attendance/me?month=YYYY-MM
const getMyMonth = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await attendance.getMonth({ user: req.user, month: req.query.month }) });
});

// @desc    Everyone's status for a day (today unless a date is given)
// @route   GET /api/attendance/team?date=YYYY-MM-DD
const getTeam = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await attendance.getTeamDay({ date: req.query.date }) });
});

// @desc    Totals for everyone for a month or a range of dates; with `user`, for one person and with their days
// @route   GET /api/attendance/report?month=YYYY-MM&user=  or  ?from=YYYY-MM-DD&to=YYYY-MM-DD&user=
const getReport = asyncHandler(async (req, res) => {
  const { month, from, to, user } = req.query;
  res.status(200).json({ success: true, data: await reports.getReport({ month, from, to, user }) });
});

// @desc    The same period as CSV
// @route   GET /api/attendance/report.csv?month=YYYY-MM  or  ?from=YYYY-MM-DD&to=YYYY-MM-DD
const exportReport = asyncHandler(async (req, res) => {
  const { month, from, to } = req.query;
  const report = await reports.getReport({ month, from, to });
  if (!report.enabled) throw attendance.fail('Attendance is not switched on.', 403, 'ATTENDANCE_OFF');
  const period = report.month || `${report.from} to ${report.to}`;
  await audit(req, 'export', undefined, `Exported the attendance report for ${period} (${report.people.length} people)`);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="attendance-${report.month || `${report.from}_${report.to}`}.csv"`);
  res.set('X-Content-Type-Options', 'nosniff');
  res.status(200).send(`\ufeff${reports.reportCsv(report)}`); // the mark makes Excel read names as UTF-8
});

// @desc    Punches that could not be verified (the last 30 days unless dates are given)
// @route   GET /api/attendance/flags?from=&to=&page=
const getFlags = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await reports.getFlags(req.query) });
});

// @route   POST /api/attendance/check-in
const checkIn = asyncHandler(async (req, res) => {
  const day = await attendance.checkIn({ user: req.user, location: locationOf(req.body), note: req.body.note, ip: req.ip });
  await audit(req, 'create', day._id, `Checked in (${outcome(day.checkIn)})`);
  res.status(201).json({ success: true, data: await attendance.getToday({ user: req.user }), message: 'Checked in' });
});

// @route   POST /api/attendance/check-out
const checkOut = asyncHandler(async (req, res) => {
  const day = await attendance.checkOut({ user: req.user, location: locationOf(req.body), note: req.body.note, ip: req.ip });
  await audit(req, 'update', day._id, `Checked out (${outcome(day.checkOut)})`);
  res.status(200).json({ success: true, data: await attendance.getToday({ user: req.user }), message: 'Checked out' });
});

// @desc    Explain one of today's flagged punches
// @route   POST /api/attendance/note
const addNote = asyncHandler(async (req, res) => {
  const day = await attendance.addNote({ user: req.user, punch: req.body.punch, note: req.body.note });
  await audit(req, 'update', day._id, `Added a note to a flagged ${req.body.punch === 'checkIn' ? 'check-in' : 'check-out'}`);
  res.status(200).json({ success: true, data: await attendance.getToday({ user: req.user }), message: 'Note added' });
});

const REQUEST = { wfh: 'WFH request', correction: 'Attendance correction' };

// @desc    Your own requests, or everyone's with attendance.manage
// @route   GET /api/attendance/requests?mine=1&status=&page=
const getRequests = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, ...(await requests.listRequests({ viewer: req.user, query: req.query })) });
});

// @route   POST /api/attendance/requests
const createRequest = asyncHandler(async (req, res) => {
  const { type, date, checkInAt, checkOutAt, reason } = req.body;
  const request = await requests.createRequest({ user: req.user, type, date, checkInAt, checkOutAt, reason });
  await audit(req, 'create', request._id, `${REQUEST[type]} sent for ${date}`);
  emails.inBackground(emails.requestSubmitted(request), request._id);
  res.status(201).json({ success: true, data: request, message: 'Request sent' });
});

// @route   PATCH /api/attendance/requests/:id/status
const decideRequest = asyncHandler(async (req, res) => {
  const { status, comment } = req.body;
  const request = await requests.decide({ id: req.params.id, actor: req.user, status, comment });
  await audit(req, 'status_change', request._id, `${REQUEST[request.type]} for ${request.date} ${status.toLowerCase()}`, { changes: { before: { status: 'Pending' }, after: { status } } });
  emails.inBackground(emails.requestDecided(request), request._id);
  res.status(200).json({ success: true, data: request, message: `Request ${status.toLowerCase()}` });
});

// @desc    Cancel your own request while it is waiting
// @route   POST /api/attendance/requests/:id/cancel
const cancelRequest = asyncHandler(async (req, res) => {
  const request = await requests.cancel({ id: req.params.id, actor: req.user });
  await audit(req, 'status_change', request._id, `${REQUEST[request.type]} for ${request.date} cancelled`, { changes: { before: { status: 'Pending' }, after: { status: 'Cancelled' } } });
  res.status(200).json({ success: true, data: request, message: 'Request cancelled' });
});

// @desc    Declared WFH days from today on: all of them for the superadmin, otherwise the ones that cover you
// @route   GET /api/attendance/wfh-days
const getWfhDays = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await requests.listWfhDays({ viewer: req.user }) });
});

// @route   POST /api/attendance/wfh-days (superadmin)
const declareWfh = asyncHandler(async (req, res) => {
  const { date, scope, users, reason } = req.body;
  const row = await requests.declareWfh({ actor: req.user, date, scope, users, reason });
  await audit(req, 'create', row._id, `Declared ${date} a WFH day for ${scope === 'all' ? 'everyone' : `${row.users.length} people`}`);
  emails.inBackground(emails.wfhDay(row), row._id);
  res.status(201).json({ success: true, data: row, message: 'WFH day added' });
});

// @route   DELETE /api/attendance/wfh-days/:id (superadmin). Soft delete, with a reason.
const removeWfh = asyncHandler(async (req, res) => {
  const row = await requests.removeWfh({ id: req.params.id, actor: req.user, reason: req.body.reason });
  await audit(req, 'delete', row._id, `Removed the WFH day ${row.date}`, { metadata: { reason: req.body.reason } });
  // A Saturday stays WFH without the declaration, so nobody is told to come in
  if (!isWfhSaturday(row.date)) emails.inBackground(emails.wfhDay(row, { removed: true }), row._id);
  res.status(200).json({ success: true, message: 'WFH day removed' });
});

// The superadmin also sees whether old locations are cleared, and how many days a run would clear now
const policyFor = async (req, policy) => ({
  ...attendance.presentPolicy(policy, req.user, req.ip),
  ...(req.user.role === 'superadmin' ? { locationCleanup: { enabled: locationCleanupEnabled(), waiting: await countOldLocations() } } : {})
});

// @route   GET /api/attendance/policy
const getPolicy = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await policyFor(req, await attendance.getPolicy()) });
});

// @route   PUT /api/attendance/policy (superadmin)
const updatePolicy = asyncHandler(async (req, res) => {
  const { policy, audit: changes } = await attendance.setPolicy(req.body, req.user);
  const moved = changes.officeMovedMeters ? ` (office location moved ${changes.officeMovedMeters} m)` : '';
  await audit(req, 'update', undefined, `Updated the attendance policy${moved}`, { changes: { before: changes.before, after: changes.after } });
  res.status(200).json({ success: true, data: await policyFor(req, policy), message: 'Attendance policy saved' });
});

// @desc    What a check-in from here would say. Records nothing.
// @route   POST /api/attendance/policy/test (superadmin)
const testLocation = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await attendance.testLocation({ location: locationOf(req.body), ip: req.ip }) });
});

module.exports = { getToday, getMyMonth, getTeam, getReport, exportReport, getFlags, checkIn, checkOut, addNote, getRequests, createRequest, decideRequest, cancelRequest, getWfhDays, declareWfh, removeWfh, getPolicy, updatePolicy, testLocation };

// Thin handlers for /api/leaves. The rules live in services/leaves.js; emails in services/leaveNotifications.js.
const AuditLog = require('../models/AuditLog');
const { asyncHandler } = require('../middleware/errorHandler');
const leaves = require('../services/leaves');
const leaveNotifications = require('../services/leaveNotifications');
const documentFiles = require('../services/documentFiles');
const holidays = require('../services/holidays');

const audit = (req, action, leaveId, description, extra = {}) => AuditLog.log({
  user: req.user._id, action, entity: 'leave', entityId: leaveId, description, ipAddress: req.ip, ...extra
});

const present = (req, leave) => leaves.getLeave({ id: leave._id, viewer: req.user });

// @desc    Leave: your own, or everyone's with leaves.manage
// @route   GET /api/leaves
const getLeaves = asyncHandler(async (req, res) => {
  const { data, pagination } = await leaves.listLeaves({ viewer: req.user, query: req.query });
  res.status(200).json({ success: true, data, pagination });
});

// @desc    One leave with its history
// @route   GET /api/leaves/:id
const getLeave = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await leaves.getLeave({ id: req.params.id, viewer: req.user }) });
});

// @desc    Counts for the page header (yours, and the review queue for managers)
// @route   GET /api/leaves/summary
const getSummary = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await leaves.summary({ viewer: req.user }) });
});

// @desc    Regular-leave allowance for a month
// @route   GET /api/leaves/balance
const getMyBalance = asyncHandler(async (req, res) => {
  const manage = leaves.canManage(req.user);
  const userId = manage && req.query.userId ? req.query.userId : req.user._id;
  res.status(200).json({ success: true, data: await leaves.getBalance({ userId, month: req.query.month }) });
});

// @desc    Day count, allowance impact and overlaps for the dates being entered (read-only)
// @route   POST /api/leaves/preview
const previewLeave = asyncHandler(async (req, res) => {
  const { leaveType, startDate, endDate, reasonCategory } = req.body;
  res.status(200).json({ success: true, data: await leaves.preview({ user: req.user, leaveType, startKey: startDate, endKey: endDate, reasonCategory, category: req.body.category }) });
});

// @desc    Apply for leave
// @route   POST /api/leaves
const createLeave = asyncHandler(async (req, res) => {
  const { leaveType, startDate, endDate, reason, category, reasonCategory } = req.body;
  const leave = await leaves.createLeave({ user: req.user, leaveType, startKey: startDate, endKey: endDate, reason, category, reasonCategory, files: req.files || [] });
  await audit(req, 'create', leave._id, `Applied for ${leaves.LEAVE_TYPE_LABELS[leaveType].toLowerCase()} (${leave.days} days)`);
  leaveNotifications.notifyInBackground({ event: 'submitted', leave, actorId: req.user._id });
  res.status(201).json({
    success: true,
    data: await present(req, leave),
    message: leaveType === 'longer' ? 'Longer leave application submitted' : 'Leave request submitted'
  });
});

// @desc    Approve or reject a pending leave
// @route   PATCH /api/leaves/:id/status
const updateLeaveStatus = asyncHandler(async (req, res) => {
  const { status, adminComments } = req.body;
  const leave = await leaves.decide({ id: req.params.id, actor: req.user, status, comment: adminComments });
  await audit(req, 'status_change', leave._id, `Leave ${status.toLowerCase()}`, { changes: { before: { status: 'Pending' }, after: { status } } });
  leaveNotifications.notifyInBackground({ event: status === 'Approved' ? 'approved' : 'rejected', leave, actorId: req.user._id });
  res.status(200).json({ success: true, data: await present(req, leave), message: `Leave ${status.toLowerCase()}` });
});

// @desc    Applicant cancels their own pending leave, or approved leave that has not started
// @route   POST /api/leaves/:id/cancel
const cancelLeave = asyncHandler(async (req, res) => {
  const { leave, from } = await leaves.cancelOwn({ id: req.params.id, actor: req.user, reason: req.body.reason });
  await audit(req, 'status_change', leave._id, 'Leave cancelled by the applicant', { changes: { before: { status: from }, after: { status: 'Cancelled' } } });
  leaveNotifications.notifyInBackground({ event: 'cancelled', leave, actorId: req.user._id });
  res.status(200).json({ success: true, data: await present(req, leave), message: 'Leave cancelled' });
});

// @desc    Administrator cancels someone's approved leave
// @route   POST /api/leaves/:id/admin-cancel
const adminCancelLeave = asyncHandler(async (req, res) => {
  const { leave } = await leaves.cancelAsAdmin({ id: req.params.id, actor: req.user, reason: req.body.reason });
  await audit(req, 'status_change', leave._id, 'Approved leave cancelled by an administrator', { changes: { before: { status: 'Approved' }, after: { status: 'Cancelled' } }, metadata: { reason: req.body.reason } });
  leaveNotifications.notifyInBackground({ event: 'admin_cancelled', leave, actorId: req.user._id });
  res.status(200).json({ success: true, data: await present(req, leave), message: 'Leave cancelled' });
});

// @desc    Soft-delete a leave record (never a hard delete)
// @route   DELETE /api/leaves/:id
const deleteLeave = asyncHandler(async (req, res) => {
  const leave = await leaves.softDelete({ id: req.params.id, actor: req.user, reason: req.body.reason });
  await audit(req, 'delete', leave._id, 'Leave record deleted', { metadata: { reason: req.body.reason } });
  res.status(200).json({ success: true, message: 'Leave record deleted' });
});

// @desc    A supporting document of a leave (owner, leaves.manage, superadmin). Audited.
// @route   GET /api/leaves/:id/documents/:docId
const downloadDocument = asyncHandler(async (req, res) => {
  const { leaveId, entry } = await leaves.getDocument({ id: req.params.id, docId: req.params.docId, viewer: req.user });
  await audit(req, 'read', leaveId, 'Downloaded a leave document', { metadata: { documentId: req.params.docId } });
  await documentFiles.sendEntryFile(req, res, entry);
});

// @desc    Company holidays (the calendar in data/holidays.json), for one year or all of them
// @route   GET /api/leaves/holidays
const getHolidays = asyncHandler(async (req, res) => {
  const { year } = req.query;
  res.status(200).json({
    success: true,
    data: { calendarVersion: holidays.calendarVersion, coverage: holidays.coverage, source: holidays.source, year: year || null, holidays: holidays.getHolidays(year) }
  });
});

// @desc    Leave bank statement: month by month, credits and the leave that used them
// @route   GET /api/leaves/bank/statement
const getBankStatement = asyncHandler(async (req, res) => {
  const userId = leaves.canManage(req.user) && req.query.userId ? req.query.userId : req.user._id;
  res.status(200).json({ success: true, data: await leaves.bankStatement({ userId }) });
});

// @desc    Dry run of a candidate bank start month for everyone (read-only, superadmin)
// @route   GET /api/leaves/bank/reconciliation
const getBankReconciliation = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await leaves.bankReconciliation({ startMonth: req.query.startMonth, cutoverMonth: req.query.cutoverMonth }) });
});

// @desc    Add a positive or negative adjustment to someone's leave bank (superadmin)
// @route   POST /api/leaves/bank/adjustments
const addBankAdjustment = asyncHandler(async (req, res) => {
  const { userId, days, month, category, reason, requestId } = req.body;
  const { entry, duplicate } = await leaves.addAdjustment({ actor: req.user, userId, days, month, category, reason, requestId });
  if (!duplicate) {
    await audit(req, 'create', entry._id, `Leave bank adjusted by ${days > 0 ? '+' : ''}${days} day(s)`, { metadata: { userId, days, month: entry.month, reason } });
  }
  res.status(duplicate ? 200 : 201).json({ success: true, data: { _id: entry._id, user: entry.user, kind: entry.kind, month: entry.month, days: entry.days, reason: entry.reason, createdAt: entry.createdAt }, message: duplicate ? 'Adjustment was already recorded' : 'Adjustment recorded' });
});

// @desc    The leave policy in force
// @route   GET /api/leaves/policy
const getPolicy = asyncHandler(async (req, res) => {
  const policy = await leaves.getPolicy();
  // The CEO address is only shown to people who can change it.
  if (req.user.role !== 'superadmin') delete policy.ceoRecipient;
  res.status(200).json({ success: true, data: { ...policy, maxRangeDays: leaves.MAX_RANGE_DAYS } });
});

// @desc    Change the leave policy (superadmin)
// @route   PUT /api/leaves/policy
const updatePolicy = asyncHandler(async (req, res) => {
  const { before, after, policy } = await leaves.setPolicy(req.body, req.user);
  await audit(req, 'update', undefined, 'Leave policy changed', { entity: 'settings', changes: { before, after } });
  res.status(200).json({ success: true, data: policy, message: 'Leave policy saved' });
});

// @desc    Emails that failed or are still waiting
// @route   GET /api/leaves/notifications
const getNotificationProblems = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await leaveNotifications.listProblems() });
});

// @desc    Try the waiting emails again now (superadmin)
// @route   POST /api/leaves/notifications/retry
const retryNotifications = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await leaveNotifications.processDue() });
});

module.exports = {
  getLeaves, getLeave, getSummary, getMyBalance, previewLeave, createLeave, updateLeaveStatus,
  downloadDocument, getHolidays, getBankStatement, getBankReconciliation, addBankAdjustment,
  cancelLeave, adminCancelLeave, deleteLeave, getPolicy, updatePolicy, getNotificationProblems, retryNotifications
};

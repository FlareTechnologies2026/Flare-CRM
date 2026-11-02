// Superadmin-only settlement and Finance report endpoints. The routes carry superadminOnly; nothing here trusts the
// client with a list of expense ids.
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const AuditLog = require('../models/AuditLog');
const settlement = require('../services/expenseSettlement');
const hiding = require('../services/expenseHiding');
const financeReport = require('../services/expenseFinanceReport');

const ctxOf = (req) => ({ user: req.user, ip: req.ip });

// @route GET /api/expenses/settlements/preview?startDate&endDate
const previewSettlement = asyncHandler(async (req, res) => {
  const data = await settlement.preview({ startKey: req.query.startDate, endKey: req.query.endDate });
  res.status(200).json({ success: true, data });
});

// @route POST /api/expenses/settlements
const executeSettlement = asyncHandler(async (req, res) => {
  const { startDate, endDate, fingerprint, token, attested, hideAfter } = req.body;
  const out = await settlement.execute({ startKey: startDate, endKey: endDate, fingerprint, token, attested, hideAfter }, ctxOf(req));
  res.status(out.replay ? 200 : 201).json({
    success: true,
    data: { batch: out.batch, replay: out.replay, notifications: out.notifications },
    message: out.replay ? 'This settlement was already recorded' : `Settled ${out.batch.expenseCount} expense(s) (${out.batch.reference})`
  });
});

// @route GET /api/expenses/settlements
const listSettlements = asyncHandler(async (req, res) => {
  const out = await settlement.list({ page: req.query.page, limit: req.query.limit });
  res.status(200).json({ success: true, ...out });
});

// @route GET /api/expenses/settlements/:id
const getSettlement = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await settlement.detail(req.params.id) });
});

// @route POST /api/expenses/settlements/:id/retry-notifications
const retryNotifications = asyncHandler(async (req, res) => {
  const summary = await settlement.sendNotifications(req.params.id, ctxOf(req));
  res.status(200).json({ success: true, data: { notifications: summary, batch: await settlement.detail(req.params.id) } });
});

// @route POST /api/expenses/settlements/:id/recover
const recoverSettlement = asyncHandler(async (req, res) => {
  const batch = await settlement.recover(req.params.id, ctxOf(req));
  res.status(200).json({ success: true, data: batch, message: `Settlement is now ${batch.status}` });
});

// @route POST /api/expenses/settlements/:id/reopen
const reopenSettlement = asyncHandler(async (req, res) => {
  const out = await settlement.reopenBatch(req.params.id, req.body.reason, ctxOf(req));
  res.status(200).json({ success: true, data: out, message: `Reopened ${out.reopened} expense(s)` });
});

// @route POST /api/expenses/:id/reopen
const reopenExpense = asyncHandler(async (req, res) => {
  const expense = await settlement.reopenExpense(req.params.id, req.body.reason, ctxOf(req));
  res.status(200).json({ success: true, data: expense, message: 'Expense reopened' });
});

// @route GET /api/expenses/hidden/preview?startDate&endDate  (what hiding would cover; both dates or neither)
const previewHide = asyncHandler(async (req, res) => {
  const data = await hiding.preview({ startKey: req.query.startDate, endKey: req.query.endDate });
  res.status(200).json({ success: true, data });
});

// @route POST /api/expenses/hidden  (hide the settled expenses of a range)
const hideExpenses = asyncHandler(async (req, res) => {
  const { startDate, endDate, fingerprint, reason } = req.body;
  const out = await hiding.hideRange({ startKey: startDate, endKey: endDate, fingerprint, reason }, ctxOf(req));
  res.status(200).json({ success: true, data: out, message: `Hid ${out.count} settled expense(s)` });
});

// @route POST /api/expenses/:id/hide
const hideExpense = asyncHandler(async (req, res) => {
  const expense = await hiding.hideExpense(req.params.id, req.body.reason, ctxOf(req));
  res.status(200).json({ success: true, data: expense, message: 'Expense hidden' });
});

// @route POST /api/expenses/:id/restore
const restoreExpense = asyncHandler(async (req, res) => {
  const expense = await hiding.restoreExpense(req.params.id, ctxOf(req));
  res.status(200).json({ success: true, data: expense, message: 'Expense restored' });
});

// @route GET /api/expenses/finance-reports  (last runs, for the status panel)
const listFinanceReports = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: { recipient: financeReport.FINANCE_REPORT_RECIPIENT, runs: await financeReport.recentRuns() } });
});

// @route POST /api/expenses/finance-reports/send  (recovery: sends the latest completed period if it has not gone out)
const sendFinanceReport = asyncHandler(async (req, res) => {
  const result = await financeReport.runFinanceReport({ manual: true });
  await AuditLog.log({ user: req.user._id, action: 'email_sent', entity: 'expense', description: `Finance report triggered manually: ${result.status}`, metadata: { kind: 'finance_report', ...result }, ipAddress: req.ip });
  if (result.status === 'failed') throw new AppError('The Finance report could not be sent. It will be retried; check the status panel.', 502);
  res.status(200).json({ success: true, data: result });
});

module.exports = {
  previewSettlement, executeSettlement, listSettlements, getSettlement, retryNotifications,
  recoverSettlement, reopenSettlement, reopenExpense, previewHide, hideExpenses, hideExpense, restoreExpense,
  listFinanceReports, sendFinanceReport
};

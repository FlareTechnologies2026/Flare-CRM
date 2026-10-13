const Card = require('../models/Card');
const User = require('../models/User');
const Leave = require('../models/Leave');
const Settings = require('../models/Settings');
const { emailTemplates } = require('./emailService');

// Fired when a user is newly assigned to a Card. Fire-and-forget from the
// caller (see services/boards/cards.js) — never await
// this in a way that blocks the request/response cycle.
const notifyCardAssignment = async ({ cardId, userId, assignedBy }) => {
  const card = await Card.findById(cardId).populate('board', 'name').populate('list', 'name');
  const assignedUser = await User.findById(userId);
  const assignedByUser = await User.findById(assignedBy);

  if (!card || !assignedUser || !assignedByUser) {
    console.warn('[notifications] Skipping card assignment email — card or user not found', {
      cardId, userId, assignedBy
    });
    return;
  }

  return emailTemplates.cardAssigned(card, assignedUser, assignedByUser);
};

const notifyExpenseLogged = async (expense) => {
  const recipient = await Settings.getValue('expense_notification_recipient', '');
  if (recipient) {
    const adminResult = await emailTemplates.expenseLoggedAdmin(expense, recipient);
    if (!adminResult?.success) {
      console.error('[notifications] Expense admin email failed:', adminResult?.error);
    }
  } else {
    console.warn('[notifications] Expense logged but no expense_notification_recipient configured — skipping admin email');
  }
  const confirmResult = await emailTemplates.expenseLoggedConfirmation(expense);
  if (!confirmResult?.success) {
    console.error('[notifications] Expense confirmation email failed:', confirmResult?.error);
  }
};

const notifyLeaveApplication = async (leaveId) => {
  const leave = await Leave.findById(leaveId).populate('user', 'firstName lastName email');
  if (!leave) {
    console.warn('[notifications] Skipping leave application email — leave not found', { leaveId });
    return;
  }
  const admins = await User.find({
    role: { $in: ['admin', 'superadmin'] },
    isActive: true,
    isServiceAccount: { $ne: true }
  });
  for (const admin of admins) {
    const result = await emailTemplates.leaveApplied(leave, admin);
    if (!result?.success) {
      console.error('[notifications] Leave application email failed for', admin.email, result?.error);
    }
  }
};

const notifyExpenseCycleConsolidated = async (employeeUser, expenses, cycleLabel) => {
  return await emailTemplates.expenseCycleConsolidated(employeeUser, expenses, cycleLabel);
};

module.exports = {
  notifyCardAssignment,
  notifyExpenseLogged,
  notifyLeaveApplication,
  notifyExpenseCycleConsolidated
};

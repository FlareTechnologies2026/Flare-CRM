const Card = require('../models/Card');
const User = require('../models/User');
const Settings = require('../models/Settings');
const { emailTemplates } = require('./emailService');

// Fired when a user is newly assigned to a Card. Fire-and-forget from the
// caller (see projectController.js's createCard/updateCard) — never await
// this in a way that blocks the request/response cycle.
const notifyCardAssignment = async ({ cardId, userId, assignedBy }) => {
  const card = await Card.findById(cardId).populate('project', 'name');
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

module.exports = {
  notifyCardAssignment,
  notifyExpenseLogged
};

const Card = require('../models/Card');
const User = require('../models/User');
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

module.exports = {
  notifyCardAssignment
};

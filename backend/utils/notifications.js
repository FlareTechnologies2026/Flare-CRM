/**
 * Placeholder notification hooks. Currently all no-ops — this file exists so
 * the Card system has a stable integration point to call into, without
 * needing to be redesigned once real notifications are built.
 *
 * To activate: this codebase already has a working email system in
 * `utils/emailService.js` (nodemailer, already live for lead/quote/invoice
 * emails). Follow the exact shape of `emailTemplates.leadAssigned()` there —
 * add a `cardAssigned(card, assignedUser, assignedByUser)` entry to that same
 * `emailTemplates` object, then call it from here instead of console.log.
 */

// Fired when a user is newly assigned to a Card. Fire-and-forget from the
// caller (see projectController.js's createCard/updateCard) — never await
// this in a way that blocks the request/response cycle.
const notifyCardAssignment = async ({ cardId, userId, assignedBy }) => {
  // TODO: replace with emailTemplates.cardAssigned(...) once activated.
  console.log(`[notifications] (placeholder, non-functional) would notify user ${userId} of assignment to card ${cardId} by ${assignedBy}`);
  return { sent: false, placeholder: true };
};

module.exports = {
  notifyCardAssignment
};

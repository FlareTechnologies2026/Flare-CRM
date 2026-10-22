// Owner-only lead notifications: routing, not access. Only these three are sent (plus the one-per-owner import summary):
//   1. a lead was assigned to you
//   2. a lead was taken away from you
//   3. a superadmin changed your lead
// Never about a person's own actions. Fire-and-forget: a failure is logged and never blocks the request.
const { emailTemplates } = require('./emailService');
const { isAssignableUser } = require('./leadAccess');

const sameUser = (a, b) => !!a && !!b && String(a._id || a) === String(b._id || b);

const quietly = (promise) => Promise.resolve(promise).catch((err) => console.error('Lead notification failed:', err.message));

const deliverable = (user) => isAssignableUser(user) && !!user.email;

const notifyAssigned = (lead, assignee, actor) => {
  if (!deliverable(assignee) || sameUser(assignee, actor)) return;
  quietly(emailTemplates.leadAssigned(lead, assignee));
};

const notifyTakenAway = (lead, previousOwner, newOwnerName, actor) => {
  if (!deliverable(previousOwner) || sameUser(previousOwner, actor)) return;
  quietly(emailTemplates.leadUnassigned(lead, previousOwner, newOwnerName));
};

// `changes`: short human sentences, one per field changed in the request.
const notifySuperadminChange = (lead, owner, actor, changes) => {
  if (!deliverable(owner) || sameUser(owner, actor) || !changes.length) return;
  quietly(emailTemplates.leadChangedBySuperadmin(lead, owner, `${actor.firstName || ''} ${actor.lastName || ''}`.trim(), changes));
};

const notifyImported = (owner, count) => {
  if (!deliverable(owner) || !count) return;
  quietly(emailTemplates.leadsImported(owner, count));
};

module.exports = { notifyAssigned, notifyTakenAway, notifySuperadminChange, notifyImported };

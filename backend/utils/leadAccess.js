// Who may change a lead. Viewing is unchanged (everyone with leads.view sees every lead); this is only about writes.
// Used by every lead write route. Route-level checkPermission (leads.edit / leads.delete) still runs first.
// Deliberately separate from utils/scope.js, whose behaviour other modules rely on.
const isSuperadmin = (user) => !!user && user.role === 'superadmin';

const sameId = (a, b) => !!a && !!b && String(a._id || a) === String(b._id || b);

const isOwner = (user, lead) => !!user && !!lead && sameId(lead.assignedTo, user._id || user.id);

const hasPermission = (user, permission) => isSuperadmin(user) || (user?.permissions || []).includes(permission);

// Everything on a lead: fields, stage, activities, follow-ups, documentation, proposal, category, conversion.
// An unowned lead can only be assigned (see canAssignLead); nothing else on it is editable by non-superadmins.
const canEditLead = (user, lead) => isSuperadmin(user) || (hasPermission(user, 'leads.edit') && isOwner(user, lead));

const canDeleteLead = (user, lead) => isSuperadmin(user) || (hasPermission(user, 'leads.delete') && isOwner(user, lead));

// Unowned leads: anyone with leads.edit may assign. Owned leads: only the owner or a superadmin may reassign.
const canAssignLead = (user, lead) => {
  if (isSuperadmin(user)) return true;
  if (!hasPermission(user, 'leads.edit')) return false;
  return !lead.assignedTo || isOwner(user, lead);
};

// An assignee must be an active person, never a service account.
const isAssignableUser = (u) => !!u && u.isActive !== false && !u.isServiceAccount;

const editDeniedMessage = (lead, ownerName) =>
  lead && lead.assignedTo
    ? `Only ${ownerName || 'the lead owner'} or a superadmin can change this lead.`
    : 'This lead has no owner yet. Assign it before making other changes.';

module.exports = { isSuperadmin, isOwner, canEditLead, canDeleteLead, canAssignLead, isAssignableUser, editDeniedMessage };

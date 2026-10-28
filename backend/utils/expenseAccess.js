// Who may change a given expense. One place for the rule, used by every expense route that acts on a single record.
//   - The owner is the claimant (paidBy). The person who submitted it (createdBy) may also manage it.
//   - A superadmin, or a user holding expenses.manage_all, may manage anyone's expense.
//   - A settled expense cannot be changed by anyone through the normal routes; only the superadmin reopen flow can.
// This is expense-specific on purpose: utils/scope.js is shared by other modules and is not changed.
const MANAGE_ALL = 'expenses.manage_all';

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);
const isSuperadmin = (user) => !!user && user.role === 'superadmin';
const canManageAll = (user) => isSuperadmin(user) || (!!user && Array.isArray(user.permissions) && user.permissions.includes(MANAGE_ALL));
const isOwner = (user, expense) => {
  const me = idOf(user);
  return !!me && (idOf(expense.paidBy) === me || idOf(expense.createdBy) === me);
};

// { allowed: true } or { allowed: false, status, message }
function canModifyExpense(user, expense) {
  if (!user || !expense) return { allowed: false, status: 403, message: 'Not authorized' };
  if (!canManageAll(user) && !isOwner(user, expense)) {
    return { allowed: false, status: 403, message: 'You can only change your own expenses' };
  }
  if (expense.settledAt) {
    return { allowed: false, status: 409, message: 'This expense is settled and can no longer be changed' };
  }
  return { allowed: true };
}

module.exports = { MANAGE_ALL, isSuperadmin, canManageAll, isOwner, canModifyExpense };

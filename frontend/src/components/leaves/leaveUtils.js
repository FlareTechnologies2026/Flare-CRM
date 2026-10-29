// Shared helpers for the Leave screens. Day counts and allowance maths come from the server (preview); nothing here
// recalculates them. Dates are IST calendar dates ('YYYY-MM-DD').
export const TYPE_LABEL = { monthly_paid: 'Regular leave', longer: 'Longer leave' };

// Status -> label, Badge variant and a text symbol (never colour alone)
export const STATUS = {
  Pending: { label: 'Pending', variant: 'warning', mark: '…' },
  Approved: { label: 'Approved', variant: 'success', mark: '✓' },
  Rejected: { label: 'Rejected', variant: 'danger', mark: '✕' },
  Expired: { label: 'Expired', variant: 'gray', mark: '–' },
  Cancelled: { label: 'Cancelled', variant: 'gray', mark: '⊘' }
};

export const can = (user, perm) => user?.role === 'superadmin' || (user?.permissions || []).includes(perm);
export const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Unknown user' : 'Unknown user');
export const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const formatKey = (key) => (key ? `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : '—');
export const monthLabel = (month) => (month ? `${FULL_MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` : '');
export const formatRange = (leave) => (leave.startKey === leave.endKey ? formatKey(leave.startKey) : `${formatKey(leave.startKey)} – ${formatKey(leave.endKey)}`);
export const dayWord = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export const todayKey = () => istDay.format(new Date());

export const formatWhen = (value) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

// "3 days" / "5 hours" / "just now"
export const waitingFor = (createdAt) => {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
  if (mins < 60) return mins < 2 ? 'just now' : `${mins} minutes`;
  if (mins < 48 * 60) return dayWord(Math.floor(mins / 60)).replace('day', 'hour');
  return dayWord(Math.floor(mins / 1440));
};

export const HISTORY_LABEL = {
  submitted: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled by the applicant',
  admin_cancelled: 'Cancelled by an administrator',
  expired: 'Expired without a decision',
  deleted: 'Record deleted'
};

export const RULES = {
  regular: (policy) => `Regular leave: up to ${dayWord(policy?.regularAllowanceDays ?? 2)} of paid leave each month. Sundays are not counted. Days waiting for a decision count too.`,
  longer: 'Longer leave: a formal application for leave beyond the regular allowance. It is sent to the CEO and the administrators, and stays pending until an administrator decides it here.'
};

// Shared helpers for the Leave screens. Day counts and allowance maths come from the server (preview); nothing here
// recalculates them. Dates are IST calendar dates ('YYYY-MM-DD').
export const TYPE_LABEL = { monthly_paid: 'Regular leave', longer: 'Longer leave' };
// From the category rules start month: paid sick leave has a balance for each month, unpaid leave has none. `paid` only
// appears on older records (before the shared Sick / Paid label stopped being offered).
export const CATEGORY_LABEL = { sick: 'Paid sick leave', unpaid: 'Unpaid leave (loss of pay)', paid: 'Paid leave (before the new policy)' };
export const REASON_LABEL = { serious_health: 'Serious health', emergency: 'Emergency', personal_planned: 'Personal / planned', other: 'Other' };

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

const catOn = (policy) => !!(policy?.bankStartMonth && policy?.categoryRulesStartMonth);

export const RULES = {
  regular: (policy) => (catOn(policy)
    ? `Regular leave: 1 or 2 working days. Paid sick leave is ${dayWord(policy.sickMonthlyDays ?? 2)} a month for your own illness or medical need, and unused days do not carry forward. Any other leave is unpaid (loss of pay). Sundays and company holidays are not counted.`
    : policy?.bankStartMonth
    ? `Regular leave: 1 or 2 working days. You earn ${dayWord(policy?.regularAllowanceDays ?? 2)} of leave every month and unused days carry over. Sundays are not counted. Days waiting for a decision count too.`
    : `Regular leave: up to ${dayWord(policy?.regularAllowanceDays ?? 2)} of paid leave each month. Sundays are not counted. Days waiting for a decision count too.`),
  longer: (policy) => (catOn(policy)
    ? 'Longer leave: more than 2 working days. Paid sick days come out of the month they fall in; any other leave is unpaid. It is sent to the CEO and the administrators, and stays pending until an administrator decides it here.'
    : policy?.bankStartMonth
    ? 'Longer leave: more than 2 working days. It uses the same leave balance, is sent to the CEO and the administrators, and stays pending until an administrator decides it here.'
    : 'Longer leave: a formal application for leave beyond the regular allowance. It is sent to the CEO and the administrators, and stays pending until an administrator decides it here.')
};

export const formatSize = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

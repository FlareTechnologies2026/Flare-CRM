// Display helpers for the Leads screens: IST date keys, rupee/dollar amounts, follow-up state, source and lost-reason
// lists. Dates that mean "a calendar day" (follow-up, close, proposal) are 'YYYY-MM-DD' strings in IST, matching the API.

const istParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

export const todayKey = (now = new Date()) => istParts.format(now);

export const addDays = (key, n) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);

const dayMonth = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayMonthYear = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// '2026-10-22' -> '22 Oct' / '22 Oct 2026'
export const shortDate = (key, withYear = false) => {
  if (!key) return '';
  const d = new Date(`${key}T00:00:00Z`);
  return (withYear ? dayMonthYear : dayMonth).format(d);
};

const dateTimeIst = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const timeIst = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
export const formatDateTimeIst = (value) => (value ? dateTimeIst.format(new Date(value)) : '');
export const formatTimeIst = (value) => (value ? timeIst.format(new Date(value)) : '');
export const dayKeyOf = (value) => todayKey(new Date(value));

// Amounts keep their own currency (they bypass the header currency toggle). Indian digit grouping for rupees.
export const formatMoney = (amount, currency = 'INR') => {
  if (amount === undefined || amount === null || amount === '') return '';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  return currency === 'USD'
    ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    : `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
};

// A datetime-local input value ('YYYY-MM-DDTHH:mm') for an instant, in the browser's local time
export const toLocalInput = (date = new Date()) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const QUICK_PICKS = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'Next week', days: 7 },
  { label: 'In 2 weeks', days: 14 },
];

// overdue | due_today | upcoming | missing | none, with the text shown on the chip
export function followUpInfo(lead, now = new Date()) {
  const closed = lead.stage === 'won' || lead.stage === 'lost';
  if (closed) return { state: 'none', label: '' };
  if (!lead.nextFollowUpDate) return { state: 'missing', label: 'Set follow-up' };
  const today = todayKey(now);
  const date = lead.nextFollowUpDate;
  if (date < today) {
    const days = daysBetween(date, today);
    return { state: 'overdue', label: `${days} day${days === 1 ? '' : 's'} overdue`, days };
  }
  if (date === today) return { state: 'due_today', label: 'Due today' };
  const ahead = daysBetween(today, date);
  return { state: 'upcoming', label: `in ${ahead} day${ahead === 1 ? '' : 's'} · ${shortDate(date)}`, days: ahead };
}

export const LEAD_SOURCES = [
  { value: 'website', label: 'Website' },
  { value: 'referral', label: 'Referral' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'cold_call', label: 'Cold call' },
  { value: 'cold_email', label: 'Cold email' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'conference', label: 'Conference' },
  { value: 'advertisement', label: 'Advertisement' },
  { value: 'partner', label: 'Partner' },
  { value: 'other', label: 'Other' },
];
export const SOURCE_LABELS = Object.fromEntries(LEAD_SOURCES.map((s) => [s.value, s.label]));
export const sourceLabel = (v) => SOURCE_LABELS[v] || (v ? String(v).replace(/_/g, ' ') : '');

export const LOST_REASONS = [
  { value: 'price_too_high', label: 'Price too high' },
  { value: 'chose_competitor', label: 'Chose a competitor' },
  { value: 'no_response', label: 'No response' },
  { value: 'not_a_fit', label: 'Not a fit' },
  { value: 'budget_or_timing', label: 'Budget or timing' },
  { value: 'in_house', label: 'Doing it in-house' },
  { value: 'other', label: 'Other' },
];
export const LOST_NOTE_MAX = 100;

// The reason a lead was lost: the code and note, or the legacy free text shown as "Other" (never truncated)
export function lostReasonText(lead) {
  if (lead.lostReasonCode) {
    const label = (LOST_REASONS.find((r) => r.value === lead.lostReasonCode) || {}).label || lead.lostReasonCode;
    return lead.lostNote ? `${label}: ${lead.lostNote}` : label;
  }
  if (lead.lostReason) return `Other: ${lead.lostReason}`;
  return '';
}

export const FLAG_LABELS = {
  needs_owner: 'Needs owner',
  needs_category: 'Needs category',
  needs_real_email: 'Needs real email',
  needs_follow_up_date: 'Needs follow-up date',
  possible_duplicate: 'Possible duplicate',
};

export const hasPerm = (user, p) => user?.role === 'superadmin' || (user?.permissions || []).includes(p);

// Who may change a lead: its owner or a superadmin (the server enforces this; the UI mirrors it)
export const ownerId = (lead) => (lead?.assignedTo && (lead.assignedTo._id || lead.assignedTo)) || null;
export const canEditLead = (user, lead) =>
  !!user && !!lead && (user.role === 'superadmin' || (hasPerm(user, 'leads.edit') && String(ownerId(lead)) === String(user._id || user.id)));
export const canDeleteLead = (user, lead) =>
  !!user && !!lead && (user.role === 'superadmin' || (hasPerm(user, 'leads.delete') && String(ownerId(lead)) === String(user._id || user.id)));
export const canAssignLead = (user, lead) =>
  !!user && !!lead && (user.role === 'superadmin' || (hasPerm(user, 'leads.edit') && (!ownerId(lead) || String(ownerId(lead)) === String(user._id || user.id))));

export const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');

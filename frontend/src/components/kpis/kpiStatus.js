import {
  CheckCircleIcon, ArrowTrendingUpIcon, ExclamationTriangleIcon, ExclamationCircleIcon, XCircleIcon,
  ClockIcon, MinusCircleIcon, EyeIcon,
} from '@heroicons/react/24/outline';

// How each server-side status is shown. The server decides the status, the progress and the explanation;
// this file only maps a status to a label, a colour variant (from Badge.js) and an icon.
// Status is always icon + text, never colour alone.
export const KPI_STATUS = {
  achieved: { label: 'Achieved', variant: 'success', Icon: CheckCircleIcon },
  on_track: { label: 'On track', variant: 'success', Icon: ArrowTrendingUpIcon },
  at_risk: { label: 'At risk', variant: 'warning', Icon: ExclamationTriangleIcon },
  partial: { label: 'Partially met', variant: 'warning', Icon: ExclamationCircleIcon },
  off_track: { label: 'Off track', variant: 'danger', Icon: XCircleIcon },
  missed: { label: 'Missed', variant: 'danger', Icon: XCircleIcon },
  too_early: { label: 'Too early', variant: 'gray', Icon: ClockIcon },
  no_data: { label: 'No data yet', variant: 'gray', Icon: MinusCircleIcon },
  not_reported: { label: 'Not reported', variant: 'gray', Icon: ExclamationTriangleIcon },
  tracking: { label: 'Tracking only', variant: 'gray', Icon: EyeIcon },
};

export const statusMeta = (status) => KPI_STATUS[status] || { label: status || '—', variant: 'gray', Icon: MinusCircleIcon };

// Buckets used for the chips and filters (grouping only: the status itself always comes from the server)
export const GOOD_STATUSES = ['achieved', 'on_track'];
export const ATTENTION_STATUSES = ['at_risk', 'off_track', 'partial', 'missed'];
export const isGood = (row) => GOOD_STATUSES.includes(row.status);
export const isAttention = (row) => ATTENTION_STATUSES.includes(row.status);
export const isOffTrack = (row) => row.status === 'off_track' || row.status === 'missed';
export const isAtRisk = (row) => row.status === 'at_risk' || row.status === 'partial';
export const isAwaiting = (row) => row.definition.source === 'manual' && (row.status === 'no_data' || row.status === 'not_reported');
export const needsUpdate = (row) => Boolean(row.canEdit && row.definition.source === 'manual' && (row.status === 'no_data' || row.status === 'not_reported' || row.stale));

export const FREQUENCY_LABEL = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly' };
export const UNIT_LABEL = { count: 'Count', percent: 'Percent', currency: 'Currency (₹)', hours: 'Hours', number: 'Number' };
export const UNIT_ADORNMENT = { count: '#', percent: '%', currency: '₹', hours: 'h', number: '' };

// Date/time in IST (the company works in India time; the server also reports period labels in IST)
export const formatIst = (iso, { time = false, year = false } = {}) => {
  if (!iso) return '';
  const opts = { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}) };
  return new Date(iso).toLocaleString('en-GB', opts);
};

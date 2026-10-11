import React from 'react';

export const variants = {
  primary: 'bg-primary-100 text-primary-800 dark:bg-primary-900 dark:text-primary-200',
  success: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  warning: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200',
  danger: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
  info: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
  gray: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200',
  accent: 'bg-accent-100 text-accent-800 dark:bg-accent-900 dark:text-accent-200',
};

const sizes = {
  sm: 'px-2 py-0.5 text-xs',
  md: 'px-2.5 py-0.5 text-sm',
  lg: 'px-3 py-1 text-base',
};

const Badge = ({ children, variant = 'primary', size = 'md', className = '' }) => (
  <span
    className={`inline-flex items-center font-medium rounded-full ${variants[variant]} ${sizes[size]} ${className}`}
  >
    {children}
  </span>
);

// Status → { label, variant } mapping, shared by StatusBadge and any caller
// that needs the raw label/color without rendering a full pill (e.g. a
// status <select> that needs to recolor itself, or a plain-text tab label).
export const statusConfig = {
  // Lead stages
  new: { label: 'New', variant: 'info' },
  qualified: { label: 'Qualified', variant: 'primary' },
  proposal: { label: 'Proposal', variant: 'warning' },
  negotiation: { label: 'Negotiation', variant: 'accent' },
  won: { label: 'Won', variant: 'success' },
  lost: { label: 'Lost', variant: 'danger' },

  // Project statuses
  planning: { label: 'Planning', variant: 'info' },
  in_progress: { label: 'In Progress', variant: 'warning' },
  on_hold: { label: 'On Hold', variant: 'gray' },
  review: { label: 'Review', variant: 'primary' },
  completed: { label: 'Completed', variant: 'success' },
  cancelled: { label: 'Cancelled', variant: 'danger' },

  // Card statuses
  todo: { label: 'To Do', variant: 'gray' },
  done: { label: 'Done', variant: 'success' },

  // Invoice statuses
  draft: { label: 'Draft', variant: 'gray' },
  sent: { label: 'Sent', variant: 'info' },
  viewed: { label: 'Viewed', variant: 'primary' },
  paid: { label: 'Paid', variant: 'success' },
  partially_paid: { label: 'Partial', variant: 'warning' },
  overdue: { label: 'Overdue', variant: 'danger' },
  refunded: { label: 'Refunded', variant: 'gray' },

  // Quote statuses
  accepted: { label: 'Accepted', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'danger' },
  expired: { label: 'Expired', variant: 'gray' },
  revised: { label: 'Revised', variant: 'info' },

  // Client statuses
  prospect: { label: 'Prospect', variant: 'info' },
  active: { label: 'Active', variant: 'success' },
  inactive: { label: 'Inactive', variant: 'gray' },
  churned: { label: 'Churned', variant: 'danger' },

  // Health statuses
  perfect: { label: 'Perfect', variant: 'success' },
  good: { label: 'Good', variant: 'success' },
  average: { label: 'Average', variant: 'warning' },
  on_track: { label: 'On Track', variant: 'success' },
  at_risk: { label: 'At Risk', variant: 'warning' },
  delayed: { label: 'Delayed', variant: 'danger' },
  critical: { label: 'Critical', variant: 'danger' },

  // KPI statuses (on_track and at_risk are shared with the health statuses above)
  achieved: { label: 'Achieved', variant: 'success' },
  partial: { label: 'Partially met', variant: 'warning' },
  off_track: { label: 'Off track', variant: 'danger' },
  missed: { label: 'Missed', variant: 'danger' },
  too_early: { label: 'Too early', variant: 'gray' },
  no_data: { label: 'No data yet', variant: 'gray' },
  not_reported: { label: 'Not reported', variant: 'gray' },
  tracking: { label: 'Tracking only', variant: 'gray' },

  // Priority
  low: { label: 'Low', variant: 'gray' },
  medium: { label: 'Medium', variant: 'info' },
  high: { label: 'High', variant: 'warning' },
  urgent: { label: 'Urgent', variant: 'danger' },
};

// Pre-configured badges for common statuses
export const StatusBadge = ({ status }) => {
  const config = statusConfig[status] || { label: status, variant: 'gray' };

  return <Badge variant={config.variant}>{config.label}</Badge>;
};

// Solid background + text classes for a given status, keyed off the same
// variant map Badge itself uses. For UI elements that need status coloring
// but aren't a <Badge> pill (e.g. a colored <select>).
export const getStatusColorClasses = (status) =>
  variants[(statusConfig[status] || {}).variant || 'gray'];

// Plain label lookup, no color — for places that intentionally want the
// text without the pill treatment (e.g. a tab label).
export const getStatusLabel = (status) => (statusConfig[status] || {}).label || status;

export default Badge;

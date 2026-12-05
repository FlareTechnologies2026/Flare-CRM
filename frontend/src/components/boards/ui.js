import React from 'react';
import { CheckIcon, ClockIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { CheckCircleIcon } from '@heroicons/react/24/solid';
import Modal from '../common/Modal';
import { LABEL_PALETTE } from './palette';
import { dueState, DUE_LABEL, formatDue } from './dates';

export const errMsg = (error, fallback = 'Something went wrong. Please try again.') =>
  error?.response?.data?.message || fallback;

export const fullName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Deleted user' : 'Deleted user');
export const initials = (u) => (u ? `${(u.firstName || '?')[0]}${(u.lastName || '')[0] || ''}`.toUpperCase() : '?');

export function Avatar({ user, size = 'sm', className = '' }) {
  const dims = size === 'xs' ? 'h-5 w-5 text-[9px]' : size === 'md' ? 'h-9 w-9 text-sm' : 'h-6 w-6 text-[10px]';
  return (
    <span
      title={fullName(user)}
      aria-label={fullName(user)}
      className={`inline-flex ${dims} items-center justify-center rounded-full bg-primary-600 font-semibold text-white ring-2 ring-white dark:ring-gray-800 ${className}`}
    >
      {initials(user)}
    </span>
  );
}

export function AvatarStack({ users = [], max = 3, size = 'sm' }) {
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  return (
    <span className="inline-flex -space-x-1.5">
      {shown.map((u) => <Avatar key={u._id} user={u} size={size} />)}
      {extra > 0 && (
        <span className="inline-flex h-6 min-w-[1.5rem] items-center justify-center rounded-full bg-gray-200 px-1 text-[10px] font-semibold text-gray-700 ring-2 ring-white dark:bg-gray-600 dark:text-gray-100 dark:ring-gray-800">
          +{extra}
        </span>
      )}
    </span>
  );
}

export function LabelChip({ label, compact = false }) {
  const c = LABEL_PALETTE[label.color] || LABEL_PALETTE.slate;
  if (compact && !label.name) {
    return <span className="inline-block h-2 w-10 rounded-full" style={{ background: c.bg }} aria-label={c.name} title={c.name} />;
  }
  return (
    <span
      className="inline-block max-w-full truncate rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4"
      style={{ background: c.bg, color: c.fg }}
      title={label.name || c.name}
    >
      {label.name || c.name}
    </span>
  );
}

const DUE_STYLES = {
  complete: 'bg-flare-green text-green-950',
  overdue: 'bg-flare-red text-white',
  soon: 'bg-amber-400 text-amber-950',
  later: 'bg-slate-900/[0.06] text-slate-700 dark:bg-white/10 dark:text-slate-100'
};

// Never colour alone: the state is also in the text, the icon and the aria-label.
export function DueBadge({ card, now, showLabel = false }) {
  const state = dueState(card, now);
  if (!state) return null;
  const Icon = state === 'complete' ? CheckIcon : state === 'overdue' ? ExclamationTriangleIcon : ClockIcon;
  const text = formatDue(card.deadline, now);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${DUE_STYLES[state]}`}
      aria-label={`${DUE_LABEL[state]}: ${text}`}
      title={`${DUE_LABEL[state]}: ${text}`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {state === 'overdue' && <span>Overdue</span>}
      {showLabel && state !== 'overdue' && <span>{DUE_LABEL[state]}</span>}
      <span>{text}</span>
    </span>
  );
}

export function CompleteCircle({ done, onToggle, disabled, size = 'h-5 w-5', alwaysVisible = false }) {
  const base = `${size} shrink-0 rounded-full transition`;
  if (done) {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
        disabled={disabled}
        aria-label="Mark incomplete"
        title="Mark incomplete"
        className="shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
      >
        <CheckCircleIcon className={`${size} text-flare-green`} />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      disabled={disabled}
      aria-label="Mark complete"
      title="Mark complete"
      className={`${base} border-2 border-gray-400 hover:border-flare-green focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-gray-500 ${alwaysVisible ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'} disabled:cursor-not-allowed`}
    />
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', danger = false, onConfirm, onCancel, busy = false }) {
  return (
    <Modal isOpen={open} onClose={onCancel} title={title} size="sm">
      <p className="text-sm text-gray-600 dark:text-gray-300 whitespace-pre-line">{message}</p>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button type="button" className="btn btn-secondary w-full" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className={`btn w-full ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-2xl bg-white/60 dark:bg-white/[0.06] ${className}`} aria-hidden="true" />;
}

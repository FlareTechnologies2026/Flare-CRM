import React from 'react';
import Modal from '../common/Modal';
import StatusChip from './StatusChip';
import { HISTORY_LABEL, TYPE_LABEL, dayWord, formatRange, formatWhen, personName } from './leaveUtils';

// Timeline of what happened to a request, oldest first. The server builds it (and rebuilds it for older records).
export const LeaveTimeline = ({ history }) => (
  <ol className="space-y-3 border-l-2 border-gray-200 dark:border-gray-700 pl-4">
    {history.map((h, i) => (
      <li key={`${h.action}-${i}`} className="relative">
        <span aria-hidden="true" className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-gray-400 dark:bg-gray-500" />
        <p className="text-sm font-medium text-gray-900 dark:text-white">{HISTORY_LABEL[h.action] || h.action}{h.by && typeof h.by === 'object' ? ` · ${personName(h.by)}` : ''}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">{formatWhen(h.at)}</p>
        {h.comment && <p className="mt-0.5 text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap break-words">“{h.comment}”</p>}
      </li>
    ))}
  </ol>
);

const Row = ({ label, children }) => (
  <div>
    <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</dt>
    <dd className="mt-0.5 text-sm text-gray-900 dark:text-white">{children}</dd>
  </div>
);

// Everything about one request, with only the actions the viewer may take (and why the others are unavailable).
const LeaveDetailModal = ({ leave, showApplicant, onClose, onCancel, onReview, onAdminCancel, onDelete }) => {
  if (!leave) return null;
  const a = leave.abilities || {};
  const note = a.reviewBlockedReason || a.cancelBlockedReason;
  return (
    <Modal isOpen={!!leave} onClose={onClose} title={`${TYPE_LABEL[leave.leaveType]}${showApplicant ? ` · ${personName(leave.user)}` : ''}`} size="lg">
      <div className="space-y-5">
        <dl className="grid grid-cols-2 gap-4">
          <Row label="Dates">{formatRange(leave)}</Row>
          <Row label="Working days">{dayWord(leave.days)}</Row>
          <Row label="Status"><StatusChip status={leave.status} /></Row>
          {showApplicant && <Row label="Applicant">{personName(leave.user)}</Row>}
        </dl>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Reason</p>
          <p className="mt-0.5 text-sm text-gray-900 dark:text-white whitespace-pre-wrap break-words">{leave.reason}</p>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">History</p>
          <LeaveTimeline history={leave.history || []} />
        </div>
        {note && <p className="text-sm text-gray-600 dark:text-gray-400" role="note">{note}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-gray-200 dark:border-gray-700 pt-4">
          {a.canReview && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => onReview(leave, 'Rejected')}><span aria-hidden="true">✕ </span>Reject…</button>
              <button type="button" className="btn btn-primary" onClick={() => onReview(leave, 'Approved')}><span aria-hidden="true">✓ </span>Approve…</button>
            </>
          )}
          {a.canCancel && <button type="button" className="btn btn-secondary" onClick={() => onCancel(leave)}>Cancel this request…</button>}
          {a.canAdminCancel && <button type="button" className="btn btn-secondary" onClick={() => onAdminCancel(leave)}>Cancel approved leave…</button>}
          {a.canDelete && <button type="button" className="btn btn-danger" onClick={() => onDelete(leave)}>Delete record…</button>}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
};

export default LeaveDetailModal;

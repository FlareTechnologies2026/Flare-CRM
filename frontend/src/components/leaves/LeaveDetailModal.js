import React from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import StatusChip from './StatusChip';
import { leaveAPI } from '../../services/api';
import { CATEGORY_LABEL, HISTORY_LABEL, REASON_LABEL, TYPE_LABEL, dayWord, errorMessage, formatRange, formatSize, formatWhen, personName } from './leaveUtils';

const download = async (leave, doc) => {
  try {
    const res = await leaveAPI.downloadDocument(leave._id, doc._id);
    const url = URL.createObjectURL(res.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = doc.filename;
    link.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    toast.error(errorMessage(e, 'Could not download this document'));
  }
};

// Timeline of what happened to a request, oldest first. The server builds it (and rebuilds it for older records).
export const LeaveTimeline = ({ history }) => (
  <ol className="space-y-3 border-l-2 border-dashed border-primary-200 pl-4 dark:border-primary-400/20">
    {history.map((h, i) => (
      <li key={`${h.action}-${i}`} className="relative">
        <span aria-hidden="true" className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-primary-400 ring-4 ring-white dark:ring-[#15171d]" />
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
      <div className="sharp-controls space-y-5">
        <dl className="grid grid-cols-2 gap-4">
          <Row label="Dates">{formatRange(leave)}</Row>
          <Row label="Working days">{dayWord(leave.days)}</Row>
          <Row label="Status"><StatusChip status={leave.status} /></Row>
          {showApplicant && <Row label="Applicant">{personName(leave.user)}</Row>}
          {leave.category && <Row label="Category">{CATEGORY_LABEL[leave.category]}</Row>}
          {leave.reasonCategory && <Row label="Reason type">{REASON_LABEL[leave.reasonCategory]}</Row>}
        </dl>
        {leave.documents && leave.documents.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Supporting documents</p>
            <ul className="space-y-1">
              {leave.documents.map((d) => (
                <li key={d._id} className="flex items-center justify-between gap-3 text-sm text-gray-900 dark:text-white">
                  <span className="truncate">{d.filename} <span className="text-xs text-gray-500 dark:text-gray-400">({formatSize(d.size)})</span></span>
                  <button type="button" className="btn btn-ghost !py-1 !px-2 text-xs" onClick={() => download(leave, d)} aria-label={`Download ${d.filename}`}>Download</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Reason</p>
          <p className="mt-0.5 text-sm text-gray-900 dark:text-white whitespace-pre-wrap break-words">{leave.reason}</p>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">History</p>
          <LeaveTimeline history={leave.history || []} />
        </div>
        {note && <p className="text-sm text-gray-600 dark:text-gray-400" role="note">{note}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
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

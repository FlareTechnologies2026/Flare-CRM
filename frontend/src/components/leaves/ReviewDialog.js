import React, { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import StatusChip from './StatusChip';
import { TYPE_LABEL, dayWord, formatRange, monthLabel, personName } from './leaveUtils';

// Approve or reject. The two read differently (symbol and wording, not colour alone): rejecting needs a reason.
const ReviewDialog = ({ isOpen, leave, mode, busy, error, onSubmit, onClose }) => {
  const [comment, setComment] = useState('');
  useEffect(() => { if (isOpen) setComment(''); }, [isOpen, leave?._id, mode]);
  if (!leave) return null;
  const reject = mode === 'Rejected';
  const ok = !reject || comment.trim().length >= 5;
  const a = leave.applicantAllowance;

  return (
    <Modal isOpen={isOpen} onClose={busy ? () => {} : onClose} title={reject ? '✕ Reject this request' : '✓ Approve this request'} size="md">
      <form onSubmit={(e) => { e.preventDefault(); if (ok && !busy) onSubmit(comment.trim()); }} className="sharp-controls space-y-4">
        <div className="rounded-2xl border border-white/80 bg-white/70 dark:border-white/[0.06] dark:bg-white/[0.04] p-3 text-sm space-y-1">
          <p className="font-medium text-gray-900 dark:text-white">{personName(leave.user)} <span className="font-normal text-gray-500 dark:text-gray-400">· {TYPE_LABEL[leave.leaveType]}</span></p>
          <p className="text-gray-700 dark:text-gray-300">{formatRange(leave)} ({dayWord(leave.days)})</p>
          <p className="text-gray-600 dark:text-gray-400 whitespace-pre-wrap break-words">{leave.reason}</p>
          {a && <p className="text-gray-600 dark:text-gray-400">Regular leave in {monthLabel(a.month)}: {a.used} approved, {a.reserved} waiting (including this one), allowance {a.allowance}.</p>}
          <StatusChip status={leave.status} />
        </div>
        <div>
          <label htmlFor="review-comment" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {reject ? 'Reason for rejecting' : 'Comment (optional)'}{reject && <span className="text-red-500"> *</span>}
          </label>
          <textarea id="review-comment" rows={3} maxLength={500} className="input" value={comment} onChange={(e) => setComment(e.target.value)} autoFocus />
          {reject && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">At least 5 characters. The applicant receives this by email.</p>}
        </div>
        {error && <p className="rounded-2xl bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Back</button>
          <button type="submit" disabled={!ok || busy} className={`btn ${reject ? 'btn-danger' : 'btn-primary'}`}>
            {busy ? 'Saving…' : reject ? 'Reject request' : 'Approve request'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default ReviewDialog;

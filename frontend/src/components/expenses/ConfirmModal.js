import React, { useEffect, useState } from 'react';
import Modal from '../common/Modal';

// A proper confirmation dialog (replaces window.confirm). With `reasonLabel` it also collects a reason.
const ConfirmModal = ({ isOpen, title, children, confirmLabel = 'Confirm', danger = false, busy = false, reasonLabel, reasonRequired = false, minReason = 5, onConfirm, onClose }) => {
  const [reason, setReason] = useState('');
  useEffect(() => { if (isOpen) setReason(''); }, [isOpen]);
  const reasonOk = !reasonLabel || !reasonRequired || reason.trim().length >= minReason;

  return (
    <Modal isOpen={isOpen} onClose={busy ? () => {} : onClose} title={title} size="sm">
      <div className="space-y-4">
        <div className="text-sm text-gray-700 dark:text-gray-300 space-y-2">{children}</div>
        {reasonLabel && (
          <div>
            <label htmlFor="confirm-reason" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {reasonLabel}{reasonRequired && <span className="text-red-500"> *</span>}
            </label>
            <textarea id="confirm-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="input" />
            {reasonRequired && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">At least {minReason} characters. This is recorded in the audit log.</p>}
          </div>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-secondary">Cancel</button>
          <button type="button" onClick={() => onConfirm(reason.trim())} disabled={busy || !reasonOk} className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default ConfirmModal;

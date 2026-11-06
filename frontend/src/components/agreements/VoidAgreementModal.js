import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { agreementAPI } from '../../services/api';
import { errorMessage } from './agreementUtils';

// Voiding is soft: the record and its PDF stay. A reason is required.
const VoidAgreementModal = ({ agreement, onClose, onVoided }) => {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (agreement) setReason(''); }, [agreement]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await agreementAPI.void(agreement._id, reason.trim());
      toast.success('Agreement marked void');
      onVoided();
    } catch (err) {
      toast.error(errorMessage(err, 'Could not void the agreement'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={!!agreement} onClose={busy ? () => {} : onClose} title="Void agreement" size="sm">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-gray-700 dark:text-gray-300">
          Mark <strong>{agreement?.referenceNumber}</strong> as void? The record and its PDF are kept. Generate a new agreement if it needs replacing.
        </p>
        <div>
          <label htmlFor="void-reason" className="label !text-xs">Reason <span className="text-red-600" aria-hidden="true">*</span></label>
          <textarea id="void-reason" className="input !py-2 !text-sm" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} />
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-danger" disabled={busy || reason.trim().length < 5}>{busy ? 'Voiding…' : 'Void agreement'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default VoidAgreementModal;

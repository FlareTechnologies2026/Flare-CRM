import React, { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import { expenseAPI } from '../../services/api';
import { downloadBlob, errorMessage } from './expenseUtils';

// Shows a receipt in the page (image or PDF) instead of forcing a download. The file is fetched with the user's token
// and shown from an object URL that is released on close.
const ReceiptPreviewModal = ({ expense, onClose }) => {
  const [state, setState] = useState({ loading: true, url: null, type: '', blob: null, error: null });

  useEffect(() => {
    if (!expense) return undefined;
    let cancelled = false;
    let objectUrl = null;
    setState({ loading: true, url: null, type: '', blob: null, error: null });
    expenseAPI.getReceipt(expense._id)
      .then((res) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(res.data);
        setState({ loading: false, url: objectUrl, type: res.data.type, blob: res.data, error: null });
      })
      .catch((e) => { if (!cancelled) setState({ loading: false, url: null, type: '', blob: null, error: errorMessage(e, 'Could not load the receipt') }); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [expense]);

  const filename = expense?.receipt?.filename || 'receipt';

  return (
    <Modal isOpen={!!expense} onClose={onClose} title="Receipt" size="xl">
      <div className="space-y-3">
        {state.loading && <div className="flex justify-center py-12" role="status" aria-label="Loading receipt"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-900" /></div>}
        {state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error}</p>}
        {state.url && state.type.startsWith('image/') && (
          <img src={state.url} alt={`Receipt for ${expense.description}`} className="max-h-[70vh] mx-auto rounded-2xl border border-white/80 dark:border-white/[0.08]" />
        )}
        {state.url && state.type === 'application/pdf' && (
          <iframe title={`Receipt for ${expense.description}`} src={state.url} className="w-full h-[70vh] rounded-2xl border border-white/80 dark:border-white/[0.08]" />
        )}
        <div className="flex justify-between items-center pt-2">
          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{filename}</p>
          <div className="flex gap-3">
            {state.blob && <button type="button" className="btn btn-secondary" onClick={() => downloadBlob(state.blob, filename)}>Download</button>}
            <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default ReceiptPreviewModal;

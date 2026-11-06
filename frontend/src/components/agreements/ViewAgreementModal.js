import React, { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import Badge from '../common/Badge';
import PdfPreview from './PdfPreview';
import FormatBadge from './FormatBadge';
import { agreementAPI } from '../../services/api';
import { downloadBlob, errorMessage } from './agreementUtils';

// Shows a saved agreement's PDF. The file is fetched with the user's token and drawn with pdf.js.
const ViewAgreementModal = ({ agreement, onClose }) => {
  const [state, setState] = useState({ loading: true, blob: null, bytes: null, error: null });

  useEffect(() => {
    if (!agreement) return undefined;
    let cancelled = false;
    setState({ loading: true, blob: null, bytes: null, error: null });
    agreementAPI.getPdf(agreement._id)
      .then(async (res) => {
        const bytes = new Uint8Array(await res.data.arrayBuffer());
        if (!cancelled) setState({ loading: false, blob: res.data, bytes, error: null });
      })
      .catch((e) => { if (!cancelled) setState({ loading: false, blob: null, bytes: null, error: errorMessage(e, 'Could not load the PDF') }); });
    return () => { cancelled = true; };
  }, [agreement]);

  const filename = agreement ? `${agreement.referenceNumber.replace(/\//g, '-')}.pdf` : 'agreement.pdf';

  return (
    <Modal isOpen={!!agreement} onClose={onClose} title={agreement ? `Agreement ${agreement.referenceNumber}` : 'Agreement'} size="xl">
      <div className="space-y-3">
        {agreement && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <span>{agreement.vendorName}</span>
            <FormatBadge format={agreement.agreementFormat} />
            {agreement.status === 'void' && <Badge variant="danger" size="sm">Void</Badge>}
          </p>
        )}
        {state.loading && <div className="flex justify-center py-12" role="status" aria-label="Loading agreement"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary-900" /></div>}
        {state.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{state.error}</p>}
        {state.bytes && <PdfPreview bytes={state.bytes} label={`Agreement ${agreement.referenceNumber}`} className="max-h-[70vh] overflow-y-auto rounded-lg bg-gray-300 p-3 dark:bg-gray-900" />}
        <div className="flex justify-end gap-3 pt-2">
          {state.blob && <button type="button" className="btn btn-secondary" onClick={() => downloadBlob(state.blob, filename)}>Download</button>}
          <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
};

export default ViewAgreementModal;

import React from 'react';
import { format } from 'date-fns';
import { PaperClipIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { broadcastAPI } from '../../services/api';
import { STATUS, statusClasses, formatBytes } from './broadcastUtils';

const fmt = (iso) => (iso ? format(new Date(iso), 'MMM d, yyyy h:mm a') : '—');

const download = async (broadcastId, att) => {
  try {
    const res = await broadcastAPI.downloadAttachment(broadcastId, att.id);
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = att.filename;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    toast.error('Could not download the file');
  }
};

// Read-only view. The email is rendered exactly as recipients get it inside a sandboxed iframe
// (no scripts, no same-origin); the preview shows the literal {{first_name}} token.
const BroadcastViewModal = ({ isOpen, onClose, broadcast, actions }) => {
  if (!broadcast) return null;
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={broadcast.subject} size="xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
          <span className={`inline-flex px-2.5 py-0.5 text-xs font-medium rounded-full ${statusClasses(broadcast.status)}`}>{STATUS[broadcast.status]?.label}</span>
          {broadcast.scheduledAt && broadcast.status === 'scheduled' && <span>Scheduled: {fmt(broadcast.scheduledAt)}</span>}
          {broadcast.sentAt && <span>Sent: {fmt(broadcast.sentAt)}</span>}
          {(broadcast.senderEmail || broadcast.fromEmail) && <span>From: {broadcast.senderEmail || broadcast.fromEmail}</span>}
          {broadcast.recipientCount > 0 && <span>{broadcast.sentCount} sent{broadcast.failedCount > 0 ? ` · ${broadcast.failedCount} rejected` : ''} of {broadcast.recipientCount}</span>}
          {broadcast.audienceMode === 'selected' && (
            <span>
              To: {broadcast.audienceSummary.unique.toLocaleString()} unique ({broadcast.audience.manualEmails.length} manual · {broadcast.audience.importedCount ? `${broadcast.audience.importedCount} imported · ` : ''}{broadcast.audience.leadCount} {broadcast.audience.leadCount === 1 ? 'lead' : 'leads'} · {broadcast.audience.investorCount} {broadcast.audience.investorCount === 1 ? 'investor' : 'investors'} selected)
            </span>
          )}
          {broadcast.audienceMode !== 'selected' && <span>To: all active leads (sent before recipients could be chosen)</span>}
        </div>
        {broadcast.lastError && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{broadcast.lastError}</p>}
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">Preview text</p>
          <p className="text-sm">{broadcast.preview}</p>
        </div>
        {broadcast.attachments?.length > 0 && (
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500 mb-1">Attachments</p>
            <ul className="space-y-1">
              {broadcast.attachments.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => download(broadcast.id, a)} className="inline-flex items-center gap-2 text-sm text-blue-600 hover:underline">
                    <PaperClipIcon className="h-4 w-4" />{a.filename} <span className="text-slate-500">({formatBytes(a.size)})</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <iframe title="Email preview" sandbox="" srcDoc={broadcast.previewHtml}
          className="w-full h-[460px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white" />
        <div className="flex justify-end gap-3">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
          {actions}
        </div>
      </div>
    </Modal>
  );
};

export default BroadcastViewModal;

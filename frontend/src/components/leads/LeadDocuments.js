import React, { useState } from 'react';
import { PencilIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import DocumentFileActions from '../common/DocumentFileActions';
import { Card, CardHeader, CardBody } from '../common/Card';
import Modal from '../common/Modal';
import { DEFAULT_MAX_PDF_BYTES, formatFileSize, pdfProblem } from '../../utils/documentFiles';
import { leadAPI, documentsAPI } from '../../services/api';
import toast from 'react-hot-toast';

// Documentation and Links: same fields and limits as on a client
const DOC_DESCRIPTION_MAX = 50;
const emptyDocForm = { title: '', driveLink: '', description: '' };
const isValidHttpUrl = (value) => {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    return false;
  }
};

const LeadDocuments = ({ leadId, documentation = [], canEdit, onChanged }) => {
  const [showModal, setShowModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [form, setForm] = useState(emptyDocForm);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState('link'); // 'link' | 'file' (adding only)
  const [file, setFile] = useState(null);
  const [pct, setPct] = useState(0);
  const [usage, setUsage] = useState(null);

  const open = (doc = null) => {
    setEditingDoc(doc);
    setForm(doc ? { title: doc.title, driveLink: doc.driveLink || '', description: doc.description || '' } : emptyDocForm);
    setMode('link');
    setFile(null);
    setPct(0);
    setShowModal(true);
  };
  const close = () => {
    if (saving) return;
    setShowModal(false);
    setEditingDoc(null);
    setForm(emptyDocForm);
    setFile(null);
  };
  const chooseMode = (next) => {
    setMode(next);
    if (next === 'file' && !usage) documentsAPI.getUsage().then((r) => setUsage(r.data.data)).catch(() => {});
  };
  const pick = (e) => {
    const picked = e.target.files?.[0] || null;
    if (!picked) { setFile(null); return; }
    const problem = pdfProblem(picked, usage?.maxFileBytes);
    if (problem) { toast.error(problem); e.target.value = ''; setFile(null); return; }
    setFile(picked);
    setForm((p) => ({ ...p, title: p.title || picked.name.replace(/\.pdf$/i, '').slice(0, 100) }));
  };

  const save = async (e) => {
    e.preventDefault();
    const editingFile = editingDoc?.kind === 'file';
    const uploading = !editingDoc && mode === 'file';
    const noun = editingFile || uploading ? 'file' : 'link';
    const payload = { title: form.title.trim(), description: form.description.trim() };
    if (!editingFile && !uploading) payload.driveLink = form.driveLink.trim();
    if (!payload.title) { toast.error('Title is required'); return; }
    if (!editingFile && !uploading && (!payload.driveLink || !isValidHttpUrl(payload.driveLink))) { toast.error('Please enter a valid link starting with http:// or https://'); return; }
    if (payload.description.length > DOC_DESCRIPTION_MAX) { toast.error(`Description can be at most ${DOC_DESCRIPTION_MAX} characters`); return; }
    if (uploading) {
      const problem = pdfProblem(file, usage?.maxFileBytes);
      if (problem) { toast.error(problem); return; }
    }
    setSaving(true);
    try {
      let response;
      if (uploading) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('title', payload.title);
        fd.append('description', payload.description);
        setPct(0);
        response = await leadAPI.uploadDocumentationFile(leadId, fd, (ev) => { if (ev.total) setPct(Math.round((ev.loaded / ev.total) * 100)); });
      } else {
        response = editingDoc ? await leadAPI.updateDocumentation(leadId, editingDoc._id, payload) : await leadAPI.addDocumentation(leadId, payload);
      }
      onChanged(response.data.data);
      toast.success(uploading ? 'PDF uploaded' : editingDoc ? (noun === 'file' ? 'File updated' : 'Link updated') : 'Link added');
      setSaving(false);
      setShowModal(false);
      setEditingDoc(null);
      setForm(emptyDocForm);
      setFile(null);
      if (uploading) documentsAPI.getUsage().then((r) => setUsage(r.data.data)).catch(() => {});
    } catch (error) {
      toast.error(error.response?.data?.message || `Failed to save ${noun}`);
      setSaving(false);
    }
  };

  const remove = async (doc) => {
    const note = doc.kind === 'file' ? ' It can be recovered by an admin for 30 days.' : '';
    if (!window.confirm(`Remove "${doc.title}"?${note}`)) return;
    try {
      const response = await leadAPI.deleteDocumentation(leadId, doc._id);
      onChanged(response.data.data);
      toast.success(doc.kind === 'file' ? 'File removed' : 'Link removed');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to remove');
    }
  };

  const savingFile = !editingDoc && mode === 'file';
  // The proposal PDF is managed in the Deal card
  const rows = documentation.filter((d) => !d.isProposal);

  return (
    <>
      <Card>
        <CardHeader action={canEdit ? <button type="button" onClick={() => open()} className="btn btn-secondary text-sm"><PlusIcon className="h-4 w-4 mr-1" aria-hidden="true" /> Add</button> : null}>
          <h2 className="text-lg font-semibold">Documentation and links</h2>
        </CardHeader>
        <CardBody className="py-2">
          {rows.length > 0 ? (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {rows.map((doc) => (
                <li key={doc._id} className="py-2 flex flex-col gap-1">
                  <p className="font-medium text-sm text-gray-900 dark:text-white truncate" title={doc.title}>{doc.title}</p>
                  <div className="flex items-center gap-3 min-w-0">
                    {doc.kind === 'file' ? (
                      <DocumentFileActions doc={doc} fetchFile={(docId, inline) => leadAPI.downloadDocumentationFile(leadId, docId, { inline })} />
                    ) : (
                      <a href={doc.driveLink} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-blue-700 hover:text-blue-900 dark:text-blue-400 flex-shrink-0">OPEN LINK</a>
                    )}
                    <p className="text-sm text-gray-600 dark:text-gray-400 truncate flex-1 min-w-0" title={doc.description || undefined}>{doc.description || ''}</p>
                    {canEdit && (
                      <div className="flex items-center flex-shrink-0">
                        <button type="button" onClick={() => open(doc)} className="p-2 text-gray-500 hover:text-blue-700" aria-label={`Edit ${doc.title}`}><PencilIcon className="h-4 w-4" /></button>
                        <button type="button" onClick={() => remove(doc)} className="p-2 text-gray-500 hover:text-red-700" aria-label={`Delete ${doc.title}`}><TrashIcon className="h-4 w-4" /></button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-gray-600 dark:text-gray-400 text-center py-3">No links or files yet.{canEdit ? ' Add a Drive link or a PDF.' : ''}</p>
          )}
        </CardBody>
      </Card>

      <Modal isOpen={showModal} onClose={close} title={editingDoc ? (editingDoc.kind === 'file' ? 'Edit file' : 'Edit link') : 'Add to documentation'} size="md">
        <form onSubmit={save} className="space-y-4">
          {!editingDoc && (
            <div className="inline-flex gap-0.5 rounded-full border border-ink-line bg-white/80 p-1 dark:border-white/10 dark:bg-white/[0.04]" role="tablist" aria-label="Add a link or upload a PDF">
              {[['link', 'Link'], ['file', 'Upload PDF']].map(([m, label]) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} disabled={saving} onClick={() => chooseMode(m)} className={`min-h-[36px] rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${mode === m ? 'bg-ink text-white shadow-pill dark:bg-white dark:text-ink' : 'text-slate-600 hover:text-ink dark:text-slate-300'}`}>{label}</button>
              ))}
            </div>
          )}
          {savingFile && (
            <div>
              <label htmlFor="doc-file" className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">PDF file <span className="text-red-600">*</span></label>
              <input id="doc-file" type="file" accept="application/pdf" onChange={pick} disabled={saving} className="input" />
              <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                {file ? `${file.name} (${formatFileSize(file.size)})` : `PDF only, up to ${formatFileSize(usage?.maxFileBytes || DEFAULT_MAX_PDF_BYTES)}.`}
                {usage && ` Storage: ${formatFileSize(usage.usedBytes)} of ${formatFileSize(usage.quotaBytes)} used.`}
              </p>
              {saving && (
                <div className="mt-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Upload progress">
                  <div className="h-2 overflow-hidden rounded-full bg-ink-line dark:bg-white/10"><div className="h-2 rounded-full bg-primary-500 transition-all" style={{ width: `${pct}%` }} /></div>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Uploading... {pct}%</p>
                </div>
              )}
            </div>
          )}
          <div>
            <label htmlFor="doc-title" className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Title <span className="text-red-600">*</span></label>
            <input id="doc-title" type="text" value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} maxLength={100} placeholder="e.g., Project brief" className="input" required />
          </div>
          {(editingDoc ? editingDoc.kind !== 'file' : mode === 'link') && (
            <div>
              <label htmlFor="doc-link" className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Link <span className="text-red-600">*</span></label>
              <input id="doc-link" type="url" value={form.driveLink} onChange={(e) => setForm((p) => ({ ...p, driveLink: e.target.value }))} placeholder="https://drive.google.com/..." className="input" required />
            </div>
          )}
          <div>
            <label htmlFor="doc-desc" className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Description / use</label>
            <input id="doc-desc" type="text" value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} maxLength={DOC_DESCRIPTION_MAX} placeholder="e.g., Signed NDA" className="input" />
            <p className="mt-1 text-xs text-right text-gray-600 dark:text-gray-400">{form.description.length} / {DOC_DESCRIPTION_MAX}</p>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={close} className="btn btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn btn-primary">{saving ? (savingFile ? 'Uploading...' : 'Saving...') : (savingFile ? 'Upload' : 'Save')}</button>
          </div>
        </form>
      </Modal>
    </>
  );
};

export default LeadDocuments;

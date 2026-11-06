import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import AgreementForm, { SECTION_OF } from './AgreementForm';
import PdfPreview from './PdfPreview';
import { agreementAPI } from '../../services/api';
import { base64ToBytes, downloadBlob, emptyForm, errorMessage, issueMap } from './agreementUtils';

const DEBOUNCE_MS = 800;
const OPEN_ALL_CLOSED = { vendor: true, agreement: false, scope: false, payment: false, additional: false };

export const LegalReviewBanner = ({ config }) => (config?.legalReview?.status === 'pending' ? (
  <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200" role="note">
    <strong>Legal review pending.</strong> This agreement template is a drafting aid and has not yet been reviewed by counsel.
  </div>
) : null);

// The Generate Agreement dialog: grouped form on the left, live PDF preview on the right (two tabs on small screens).
// Everything that decides whether the agreement is valid comes from the server; the preview is rendered there too.
const GenerateAgreementModal = ({ isOpen, onClose, onCreated, config, canEditProfile }) => {
  const [form, setForm] = useState(emptyForm);
  const baseline = useRef(JSON.stringify(emptyForm()));
  const [touched, setTouched] = useState(() => new Set());
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(OPEN_ALL_CLOSED);
  const [tab, setTab] = useState('details');
  const [preview, setPreview] = useState({ loading: false, bytes: null, complete: false, issues: [], warnings: [], pages: 0, stamp: '', error: null });
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState(null);
  const [serverIssues, setServerIssues] = useState([]);
  const seq = useRef(0);
  const controller = useRef(null);
  const timer = useRef(null);

  // Start clean every time the dialog opens
  useEffect(() => {
    if (!isOpen) return;
    const fresh = emptyForm();
    baseline.current = JSON.stringify(fresh);
    setForm(fresh); setTouched(new Set()); setShowAll(false); setOpen(OPEN_ALL_CLOSED); setTab('details');
    setPreview({ loading: false, bytes: null, complete: false, issues: [], warnings: [], pages: 0, stamp: '', error: null });
    setCreated(null); setServerIssues([]); setSubmitting(false);
  }, [isOpen]);

  const stamp = useMemo(() => JSON.stringify(form), [form]);
  const dirty = stamp !== baseline.current;

  // Debounced, abortable preview: only the latest request's answer is used, and renders are never queued.
  useEffect(() => {
    if (!isOpen || created) return undefined;
    seq.current += 1;
    const mine = seq.current;
    setPreview((p) => ({ ...p, loading: true }));
    const run = () => {
      if (seq.current !== mine) return;
      if (controller.current) controller.current.abort();
      const c = new AbortController();
      controller.current = c;
      agreementAPI.preview(form, c.signal).then((res) => {
        if (seq.current !== mine) return;
        const d = res.data.data;
        setPreview({ loading: false, bytes: base64ToBytes(d.pdf), complete: d.complete, issues: d.issues, warnings: d.warnings || [], pages: d.pages, stamp: JSON.stringify(form), error: null });
        setServerIssues([]);
      }).catch((e) => {
        if (e.code === 'ERR_CANCELED' || seq.current !== mine) return;
        if (e.response && e.response.status === 429) { timer.current = setTimeout(run, 500); return; }
        setPreview((p) => ({ ...p, loading: false, error: errorMessage(e, 'The preview could not be updated') }));
      });
    };
    timer.current = setTimeout(run, DEBOUNCE_MS);
    return () => clearTimeout(timer.current);
  }, [form, isOpen, created]);

  useEffect(() => () => { seq.current += 1; clearTimeout(timer.current); if (controller.current) controller.current.abort(); }, []);

  const issues = serverIssues.length ? serverIssues : preview.issues;
  const errors = useMemo(() => issueMap(issues), [issues]);
  const fresh = preview.stamp === stamp && !preview.loading;
  const canGenerate = fresh && preview.complete && !submitting;

  const requestClose = () => {
    if (submitting) return;
    if (!created && dirty && !window.confirm('Close without generating? What you have entered will be lost.')) return;
    onClose();
  };

  const touch = useCallback((path) => setTouched((t) => (t.has(path) ? t : new Set(t).add(path))), []);

  const jump = (field) => {
    touch(field);
    setOpen((o) => ({ ...o, [SECTION_OF(field)]: true }));
    setTab('details');
    setTimeout(() => {
      const el = document.getElementById(`f-${field.replace(/\./g, '-')}`);
      if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); }
    }, 60);
  };

  const openInNewTab = () => {
    if (!preview.bytes) return;
    const url = URL.createObjectURL(new Blob([preview.bytes], { type: 'application/pdf' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const downloadDraft = () => preview.bytes && downloadBlob(new Blob([preview.bytes], { type: 'application/pdf' }), 'agreement-draft.pdf');

  const nameOf = (a) => `${a.referenceNumber.replace(/\//g, '-')}.pdf`;
  const download = async (a) => {
    try {
      const res = await agreementAPI.getPdf(a._id);
      downloadBlob(res.data, nameOf(a));
    } catch (e) {
      toast.error(errorMessage(e, 'Could not download the PDF'));
    }
  };

  const generate = async () => {
    setSubmitting(true);
    try {
      const res = await agreementAPI.create(form);
      const a = res.data.data;
      setCreated(a);
      onCreated(a);
      toast.success(`Agreement ${a.referenceNumber} generated`);
      await download(a);
    } catch (e) {
      const list = e.response?.data?.errors;
      if (Array.isArray(list)) { setServerIssues(list); setShowAll(true); toast.error('Some details need attention'); } else toast.error(errorMessage(e, 'Could not generate the agreement'));
    } finally {
      setSubmitting(false);
    }
  };

  const tabClass = (name) => `flex-1 rounded-lg px-3 py-2 text-sm font-medium ${tab === name ? 'bg-primary-900 text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'}`;

  return (
    <Modal isOpen={isOpen} onClose={requestClose} title="Generate agreement" size="full">
      {created ? (
        <div className="space-y-4 py-4 text-center">
          <p className="text-4xl" aria-hidden="true">✓</p>
          <p className="text-lg font-semibold text-gray-900 dark:text-white" role="status">Agreement generated</p>
          <p className="text-sm text-gray-700 dark:text-gray-300">Reference number <strong>{created.referenceNumber}</strong>. It has been added to the register and the PDF was downloaded.</p>
          <div className="flex justify-center gap-3">
            <button type="button" className="btn btn-secondary" onClick={() => download(created)}>Download again</button>
            <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <LegalReviewBanner config={config} />
          {errors.company && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200" role="alert">
              {errors.company}{canEditProfile ? ' Use the Company details panel on the Agreements page.' : ''}
            </div>
          )}
          <div className="flex gap-2 lg:hidden" role="tablist" aria-label="Agreement form and preview">
            <button type="button" role="tab" id="tab-details" aria-selected={tab === 'details'} aria-controls="panel-details" className={tabClass('details')} onClick={() => setTab('details')}>Details</button>
            <button type="button" role="tab" id="tab-preview" aria-selected={tab === 'preview'} aria-controls="panel-preview" className={tabClass('preview')} onClick={() => setTab('preview')}>Preview{issues.length > 0 ? ` (${issues.length} to fix)` : ''}</button>
          </div>
          <div className="grid gap-4 lg:grid-cols-[45fr_55fr]">
            <div id="panel-details" role="tabpanel" aria-labelledby="tab-details" className={`${tab === 'details' ? '' : 'hidden'} max-h-[66vh] overflow-y-auto pr-1 lg:block`}>
              <AgreementForm formats={config?.formats} form={form} onChange={setForm} errors={errors} touched={touched} onTouch={touch} showAll={showAll} open={open} setOpen={setOpen} />
            </div>
            <div id="panel-preview" role="tabpanel" aria-labelledby="tab-preview" className={`${tab === 'preview' ? '' : 'hidden'} lg:block`}>
              <div className="space-y-2 lg:sticky lg:top-0">
                <div className="flex items-center justify-between gap-2 text-sm" aria-live="polite">
                  {preview.complete && fresh
                    ? <span className="font-medium text-green-700 dark:text-green-400">✓ Ready to generate{preview.pages ? ` · ${preview.pages} pages` : ''}</span>
                    : <span className="font-medium text-amber-700 dark:text-amber-400">{preview.loading ? 'Updating preview…' : `${issues.length} thing${issues.length === 1 ? '' : 's'} still to fix`}</span>}
                  <span className="flex gap-2">
                    <button type="button" className="btn btn-secondary !px-3 !py-1 !text-xs" onClick={openInNewTab} disabled={!preview.bytes}>Open in new tab</button>
                    <button type="button" className="btn btn-secondary !px-3 !py-1 !text-xs" onClick={downloadDraft} disabled={!preview.bytes}>Download draft</button>
                  </span>
                </div>
                {preview.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{preview.error}</p>}
                {issues.length > 0 && (
                  <details className="rounded-lg border border-gray-200 text-sm dark:border-gray-700" open={issues.length <= 6}>
                    <summary className="cursor-pointer px-3 py-2 font-medium text-gray-800 dark:text-gray-200">What is still missing ({issues.length})</summary>
                    <ul className="max-h-36 space-y-1 overflow-y-auto px-3 pb-2">
                      {issues.filter((i) => i.field !== 'company').map((i, n) => (
                        <li key={`${i.field}-${n}`}><button type="button" className="text-left text-red-700 underline dark:text-red-300" onClick={() => jump(i.field)}>{i.message}</button></li>
                      ))}
                    </ul>
                  </details>
                )}
                {preview.warnings.length > 0 && <ul className="text-xs text-amber-700 dark:text-amber-400">{preview.warnings.map((w) => <li key={w.field}>! {w.message}</li>)}</ul>}
                <PdfPreview bytes={preview.bytes} label="Agreement preview" className="max-h-[58vh] overflow-y-auto rounded-lg bg-gray-300 p-3 dark:bg-gray-900" />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
            {!canGenerate && !submitting && <span className="mr-auto text-xs text-gray-500 dark:text-gray-400">{preview.loading ? 'Checking…' : 'Fix what is missing to enable Generate.'}</span>}
            <button type="button" className="btn btn-secondary" onClick={requestClose} disabled={submitting}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={generate} disabled={!canGenerate}>{submitting ? 'Generating…' : 'Generate and download'}</button>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default GenerateAgreementModal;

import React, { useMemo, useRef, useState } from 'react';
import { ArrowUpTrayIcon, ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import Modal from './common/Modal';
import { Field, describe, OwnerPicker, FollowUpPicker } from './leads/LeadUi';
import { CategoryRadio } from './leads/CategoryBadge';
import { leadAPI } from '../services/api';
import { parseCsv, mapLeadRow } from '../utils/csvImport';
import { LEAD_SOURCES, todayKey, sourceLabel } from '../utils/leadFormat';
import toast from 'react-hot-toast';

const CHUNK = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STEPS = ['Upload', 'Defaults', 'Review', 'Result'];

// Same rules the server applies to a new lead, so most problems are caught before anything is sent.
function rowProblems(fields, defaults) {
  const problems = [];
  if (!fields.firstName) problems.push('No name');
  else if (!fields.lastName) problems.push('Needs a first and last name');
  if (!fields.company) problems.push('No company');
  if (!fields.email) problems.push('No email address');
  else if (!EMAIL_RE.test(fields.email)) problems.push('Email address is not valid');
  if (fields.phone) {
    const digits = fields.phone.replace(/\D/g, '').length;
    if (!/^\+?[\d\s\-()]+$/.test(fields.phone) || digits < 7 || digits > 15) problems.push('Phone number is not valid');
  }
  if (fields.linkedinUrl) {
    try {
      const host = new URL(/^https?:\/\//i.test(fields.linkedinUrl) ? fields.linkedinUrl : `https://${fields.linkedinUrl}`).hostname.toLowerCase();
      if (!(host === 'linkedin.com' || host.endsWith('.linkedin.com'))) problems.push('LinkedIn link is not valid');
    } catch (e) { problems.push('LinkedIn link is not valid'); }
  }
  if (!fields.phone && !fields.linkedinUrl) problems.push('Needs a phone number or a LinkedIn link');
  if (!fields.source && !defaults.source) problems.push('No source');
  return problems;
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

const ImportLeadsModal = ({ isOpen, onClose, onComplete, services = [], me }) => {
  const fileRef = useRef(null);
  const [step, setStep] = useState(0);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]); // [{ fields, rawName, rowNumber }]
  const [defaults, setDefaults] = useState({ assignedTo: me?._id || me?.id || '', category: '', source: '', servicesInterested: [], expectedCloseDate: '', nextFollowUpDate: '' });
  const [errors, setErrors] = useState({});
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState(null);

  const reset = () => {
    setStep(0); setFileName(''); setRows([]); setErrors({}); setResult(null); setProgress({ done: 0, total: 0 });
    setDefaults({ assignedTo: me?._id || me?.id || '', category: '', source: '', servicesInterested: [], expectedCloseDate: '', nextFollowUpDate: '' });
    if (fileRef.current) fileRef.current.value = '';
  };
  const close = () => {
    if (importing) return;
    const finished = !!result;
    reset();
    onClose();
    if (finished) onComplete?.();
  };

  const pickFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseCsv(String(reader.result));
        if (!parsed.length) { toast.error('No data rows found in that CSV.'); reset(); return; }
        setRows(parsed.map((r, i) => mapLeadRow(r, i)));
        setStep(1);
      } catch (err) { toast.error('Could not parse that file as CSV.'); reset(); }
    };
    reader.onerror = () => { toast.error('Could not read that file.'); reset(); };
    reader.readAsText(file);
  };

  const setDefault = (patch) => { setDefaults((d) => ({ ...d, ...patch })); setErrors({}); };
  const toggleService = (id) => setDefault({ servicesInterested: defaults.servicesInterested.includes(id) ? defaults.servicesInterested.filter((x) => x !== id) : [...defaults.servicesInterested, id] });

  const checkDefaults = () => {
    const e = {};
    const today = todayKey();
    if (!defaults.assignedTo) e.assignedTo = 'Choose an owner';
    if (!defaults.category) e.category = 'Choose a category';
    if (!defaults.servicesInterested.length) e.servicesInterested = 'Choose at least one service';
    if (!defaults.expectedCloseDate) e.expectedCloseDate = 'Choose the expected close date';
    else if (defaults.expectedCloseDate < today) e.expectedCloseDate = 'The date cannot be in the past';
    if (!defaults.nextFollowUpDate) e.nextFollowUpDate = 'Choose the next follow-up date';
    else if (defaults.nextFollowUpDate < today) e.nextFollowUpDate = 'The date cannot be in the past';
    setErrors(e);
    if (!Object.keys(e).length) setStep(2);
  };

  // Review: valid rows, rejected rows with reasons, and repeats inside the file
  const review = useMemo(() => {
    const seenEmail = new Map();
    const seenPhone = new Map();
    const valid = [];
    const rejected = [];
    const repeats = [];
    rows.forEach((r) => {
      const problems = rowProblems(r.fields, defaults);
      if (problems.length) { rejected.push({ ...r, reason: problems.join('; ') }); return; }
      valid.push(r);
      const phoneKey = r.fields.phone.replace(/\D/g, '').slice(-10);
      if (seenEmail.has(r.fields.email)) repeats.push({ row: r.rowNumber, with: seenEmail.get(r.fields.email), field: 'email' });
      else if (phoneKey && seenPhone.has(phoneKey)) repeats.push({ row: r.rowNumber, with: seenPhone.get(phoneKey), field: 'phone' });
      seenEmail.set(r.fields.email, r.rowNumber);
      if (phoneKey) seenPhone.set(phoneKey, r.rowNumber);
    });
    return { valid, rejected, repeats };
  }, [rows, defaults]);

  const run = async () => {
    setImporting(true);
    setProgress({ done: 0, total: review.valid.length });
    const created = [];
    const warned = [];
    const serverRejected = [];
    try {
      for (let i = 0; i < review.valid.length; i += CHUNK) {
        const chunk = review.valid.slice(i, i + CHUNK);
        const body = {
          defaults: { ...defaults, source: defaults.source || undefined },
          rows: chunk.map((r) => ({ ...r.fields, rowNumber: r.rowNumber }))
        };
        const res = await leadAPI.importRows(body);
        res.data.data.results.forEach((r) => {
          if (r.status === 'rejected') serverRejected.push({ rowNumber: r.row, reason: (r.errors || []).map((x) => x.message).join('; ') });
          else { created.push(r); if (r.status === 'duplicate_warning') warned.push(r); }
        });
        setProgress({ done: Math.min(i + CHUNK, review.valid.length), total: review.valid.length });
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'The import stopped early. Rows already created are kept.');
    }
    const byRow = new Map(rows.map((r) => [r.rowNumber, r]));
    const rejected = [
      ...review.rejected.map((r) => ({ rowNumber: r.rowNumber, name: r.rawName || r.fields.company, email: r.fields.email, reason: r.reason })),
      ...serverRejected.map((r) => ({ rowNumber: r.rowNumber, name: byRow.get(r.rowNumber)?.rawName, email: byRow.get(r.rowNumber)?.fields.email, reason: r.reason }))
    ].sort((a, b) => a.rowNumber - b.rowNumber);
    setResult({ created: created.length, rejected, duplicates: warned.map((w) => ({ ...w, name: byRow.get(w.row)?.rawName })) });
    setImporting(false);
    setStep(3);
  };

  const downloadRejected = () => {
    const lines = [['Row', 'Name', 'Email', 'Reason'].map(csvCell).join(',')];
    result.rejected.forEach((r) => lines.push([r.rowNumber, r.name, r.email, r.reason].map(csvCell).join(',')));
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'rejected-leads.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Modal isOpen={isOpen} onClose={close} title="Import leads from CSV" size="xl">
      <ol className="flex items-center gap-2 mb-5 text-sm" aria-label="Import steps">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? 'step' : undefined} className={`flex items-center gap-2 ${i === step ? 'font-semibold text-gray-900 dark:text-white' : 'text-gray-600 dark:text-gray-400'}`}>
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${i <= step ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'border border-ink-line bg-white text-slate-500 dark:border-white/10 dark:bg-white/[0.06]'}`}>{i + 1}</span>
            <span className={i === step ? '' : 'hidden sm:inline'}>{label}</span>
            {i < STEPS.length - 1 && <span aria-hidden="true" className="text-gray-400">/</span>}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="space-y-4">
          <p className="text-sm text-gray-800 dark:text-gray-200">
            Upload a CSV with the columns <span className="font-mono text-xs">Lead Name, Company, Email, Phone, LinkedIn, Lead Source</span>.
            Every lead needs a name, company, email and a phone number or LinkedIn link. Rows that do not are rejected with a reason; nothing is made up for them.
          </p>
          <input ref={fileRef} id="lead-csv" type="file" accept=".csv,text/csv" onChange={pickFile} className="hidden" aria-label="Choose CSV file" />
          <button type="button" onClick={() => fileRef.current?.click()} className="btn btn-primary inline-flex items-center"><ArrowUpTrayIcon className="h-4 w-4 mr-2" aria-hidden="true" />Choose CSV file</button>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-5">
          <p className="text-sm text-gray-800 dark:text-gray-200"><strong>{rows.length}</strong> rows read from <span className="font-mono text-xs">{fileName}</span>. These settings apply to every lead in the file. A value in the file wins over the source default.</p>
          <OwnerPicker id="imp-owner" value={defaults.assignedTo} onChange={(v) => setDefault({ assignedTo: v })} error={errors.assignedTo} me={me} />
          <div id="imp-category"><CategoryRadio value={defaults.category} onChange={(v) => setDefault({ category: v })} error={errors.category} name="import-category" /></div>
          <Field id="imp-source" label="Source (when the file has none)" hint="Rows with a Lead Source column keep their own source.">
            <select id="imp-source" value={defaults.source} onChange={(e) => setDefault({ source: e.target.value })} className="input sm:max-w-xs">
              <option value="">No default</option>
              {LEAD_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
          <fieldset>
            <legend className="text-sm font-medium text-gray-800 dark:text-gray-200 mb-1">Services interested <span className="text-red-600" aria-hidden="true">*</span></legend>
            <div className="flex flex-wrap gap-2">
              {services.map((s) => {
                const on = defaults.servicesInterested.includes(s._id);
                return <button key={s._id} type="button" aria-pressed={on} onClick={() => toggleService(s._id)} className={`min-h-[36px] rounded-full border px-4 text-sm font-medium transition-all ${on ? 'border-ink bg-ink text-white shadow-pill dark:border-white dark:bg-white dark:text-ink' : 'border-ink-line bg-white/80 text-ink hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'}`}>{s.name}</button>;
              })}
            </div>
            {errors.servicesInterested && <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.servicesInterested}</p>}
          </fieldset>
          <Field id="imp-close" label="Expected close date" required error={errors.expectedCloseDate}>
            <input {...describe('imp-close', { error: errors.expectedCloseDate })} type="date" min={todayKey()} value={defaults.expectedCloseDate} onChange={(e) => setDefault({ expectedCloseDate: e.target.value })} className="input sm:max-w-xs" />
          </Field>
          <FollowUpPicker id="imp-next" value={defaults.nextFollowUpDate} onChange={(v) => setDefault({ nextFollowUpDate: v })} error={errors.nextFollowUpDate} />
          <div className="flex justify-between gap-3 pt-2">
            <button type="button" onClick={reset} className="btn btn-secondary">Choose a different file</button>
            <button type="button" onClick={checkDefaults} className="btn btn-primary">Review rows</button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div className="rounded-2xl bg-green-50 dark:bg-green-900/20 p-3"><p className="text-2xl font-bold text-green-800 dark:text-green-300">{review.valid.length}</p><p className="text-green-900 dark:text-green-200">ready to import</p></div>
            <div className="rounded-2xl bg-red-50 dark:bg-red-900/20 p-3"><p className="text-2xl font-bold text-red-800 dark:text-red-300">{review.rejected.length}</p><p className="text-red-900 dark:text-red-200">will be rejected</p></div>
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-900/20 p-3"><p className="text-2xl font-bold text-amber-900 dark:text-amber-300">{review.repeats.length}</p><p className="text-amber-900 dark:text-amber-200">repeated inside the file</p></div>
          </div>
          {review.rejected.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-1">Rejected rows</h3>
              <div className="max-h-56 overflow-auto rounded-2xl border border-red-200 dark:border-red-800">
                <table className="min-w-full text-sm">
                  <thead className="bg-red-50 dark:bg-red-900/20 sticky top-0"><tr className="text-left text-red-900 dark:text-red-200"><th scope="col" className="px-3 py-2">Row</th><th scope="col" className="px-3 py-2">Name</th><th scope="col" className="px-3 py-2">Why</th></tr></thead>
                  <tbody className="divide-y divide-red-100 dark:divide-red-900/40">
                    {review.rejected.map((r) => <tr key={r.rowNumber} className="text-gray-900 dark:text-gray-100"><td className="px-3 py-1.5">{r.rowNumber}</td><td className="px-3 py-1.5">{r.rawName || r.fields.company || r.fields.email}</td><td className="px-3 py-1.5">{r.reason}</td></tr>)}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {review.repeats.length > 0 && (
            <p className="text-sm text-amber-900 dark:text-amber-200">
              Possible duplicates inside the file: {review.repeats.slice(0, 6).map((r) => `row ${r.row} repeats row ${r.with} (${r.field})`).join(', ')}{review.repeats.length > 6 ? '...' : ''}. They are still imported, and flagged afterwards. Duplicates of leads already in the CRM are reported once the import finishes.
            </p>
          )}
          <div className="max-h-56 overflow-auto rounded-2xl border border-white/80 bg-white/60 dark:border-white/[0.06] dark:bg-white/[0.03]">
            <table className="min-w-full text-sm">
              <caption className="sr-only">Rows ready to import</caption>
              <thead className="sticky top-0 bg-[#f3f5f9] dark:bg-[#15171d]"><tr className="text-left text-gray-700 dark:text-gray-200"><th scope="col" className="px-3 py-2">Row</th><th scope="col" className="px-3 py-2">Name</th><th scope="col" className="px-3 py-2">Company</th><th scope="col" className="px-3 py-2">Email</th><th scope="col" className="px-3 py-2">Source</th></tr></thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {review.valid.map((r) => <tr key={r.rowNumber} className="text-gray-900 dark:text-gray-100"><td className="px-3 py-1.5">{r.rowNumber}</td><td className="px-3 py-1.5">{r.rawName}</td><td className="px-3 py-1.5">{r.fields.company}</td><td className="px-3 py-1.5">{r.fields.email}</td><td className="px-3 py-1.5">{sourceLabel(r.fields.source || defaults.source)}</td></tr>)}
              </tbody>
            </table>
          </div>
          {importing && (
            <div role="progressbar" aria-valuenow={progress.done} aria-valuemin={0} aria-valuemax={progress.total} aria-label="Import progress">
              <div className="progress-bar w-full"><div className="progress-bar-fill" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
              <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">Importing {progress.done} of {progress.total}...</p>
            </div>
          )}
          <div className="flex justify-between gap-3 pt-2">
            <button type="button" disabled={importing} onClick={() => setStep(1)} className="btn btn-secondary">Back</button>
            <button type="button" disabled={importing || review.valid.length === 0} onClick={run} className="btn btn-primary">Import {review.valid.length} lead{review.valid.length === 1 ? '' : 's'}</button>
          </div>
        </div>
      )}

      {step === 3 && result && (
        <div className="space-y-4" role="status">
          <p className="text-sm text-gray-900 dark:text-gray-100">
            <strong className="text-green-800 dark:text-green-300">{result.created}</strong> imported
            {result.rejected.length > 0 && <>, <strong className="text-red-800 dark:text-red-300">{result.rejected.length}</strong> rejected</>}
            {result.duplicates.length > 0 && <>, <strong className="text-amber-900 dark:text-amber-300">{result.duplicates.length}</strong> possible duplicates</>}.
          </p>
          {result.duplicates.length > 0 && <p className="text-sm text-amber-900 dark:text-amber-200">Possible duplicates were imported and flagged. Use the "Possible duplicate" filter on the Leads page to review them.</p>}
          {result.rejected.length > 0 && (
            <div className="max-h-56 overflow-auto rounded-2xl border border-red-200 dark:border-red-800">
              <table className="min-w-full text-sm">
                <thead className="bg-red-50 dark:bg-red-900/20 sticky top-0"><tr className="text-left text-red-900 dark:text-red-200"><th scope="col" className="px-3 py-2">Row</th><th scope="col" className="px-3 py-2">Name</th><th scope="col" className="px-3 py-2">Why</th></tr></thead>
                <tbody className="divide-y divide-red-100 dark:divide-red-900/40">
                  {result.rejected.map((r) => <tr key={r.rowNumber} className="text-gray-900 dark:text-gray-100"><td className="px-3 py-1.5">{r.rowNumber}</td><td className="px-3 py-1.5">{r.name || r.email}</td><td className="px-3 py-1.5">{r.reason}</td></tr>)}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            {result.rejected.length > 0 && <button type="button" onClick={downloadRejected} className="btn btn-secondary inline-flex items-center"><ArrowDownTrayIcon className="h-4 w-4 mr-2" aria-hidden="true" />Download rejected rows</button>}
            <button type="button" onClick={close} className="btn btn-primary">Done</button>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default ImportLeadsModal;

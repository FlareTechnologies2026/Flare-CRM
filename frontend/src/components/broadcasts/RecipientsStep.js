import React, { useEffect, useMemo, useState } from 'react';
import { EnvelopeIcon } from '@heroicons/react/24/outline';
import ManualEmailInput from './ManualEmailInput';
import RecipientPicker from './RecipientPicker';
import CsvContactsImport from './CsvContactsImport';
import { broadcastAPI } from '../../services/api';

const FieldError = ({ id, children }) =>
  children ? <p id={id} role="alert" className="mt-1 text-sm text-red-600">{children}</p> : null;

// Step 2 of the broadcast wizard: who it is sent from, and who it is sent to.
// The recipient total shown here comes from the server's own resolver (the same code the real send uses),
// so it reflects duplicates and unusable addresses exactly.
const RecipientsStep = ({
  senders, senderEmail, onSenderChange,
  manualEmails, onManualChange, maxManual,
  importedContacts, onImportedChange,
  selected, onSelect, onUnselect,
  errors, onSummary, legacyNotice,
}) => {
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(false);
  const [loading, setLoading] = useState(false);

  const leadIds = useMemo(() => Object.keys(selected.lead || {}), [selected.lead]);
  const investorIds = useMemo(() => Object.keys(selected.investor || {}), [selected.investor]);

  useEffect(() => {
    if (!manualEmails.length && !leadIds.length && !investorIds.length && !importedContacts.length) {
      setPreview(null);
      setPreviewError(false);
      onSummary(null);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await broadcastAPI.previewRecipients({ manualEmails, leadIds, investorIds, importedContacts });
        if (cancelled) return;
        setPreview(res.data.data);
        setPreviewError(false);
        onSummary(res.data.data.summary);
      } catch (e) {
        if (!cancelled) { setPreviewError(true); onSummary(undefined); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualEmails, leadIds, investorIds, importedContacts]);

  const existing = useMemo(() => new Set(preview?.existingManual || []), [preview]);
  const s = preview?.summary;

  return (
    <div className="space-y-6">
      {legacyNotice && (
        <p role="note" className="rounded-lg bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          This broadcast was created before recipients could be chosen, so it would go to every active lead. Choose recipients below to replace that.
        </p>
      )}

      <section aria-labelledby="bc-from-label">
        <label id="bc-from-label" htmlFor="bc-from" className="label">From email</label>
        <select
          id="bc-from"
          className="input"
          value={senderEmail || ''}
          onChange={(e) => onSenderChange(e.target.value)}
          aria-invalid={!!errors.senderEmail}
          aria-describedby="bc-from-help bc-from-err"
        >
          <option value="" disabled>Select a sender address…</option>
          {senders.map((s2) => <option key={s2} value={s2}>{s2}</option>)}
        </select>
        <p id="bc-from-help" className="mt-1 text-xs text-slate-500">
          {senderEmail ? <>Recipients will see this broadcast as sent from <strong className="font-medium">{senderEmail}</strong>.</> : 'This address appears as the sender of the broadcast.'}
        </p>
        <FieldError id="bc-from-err">{errors.senderEmail}</FieldError>
      </section>

      <section aria-label="Recipients" className="space-y-4">
        <div>
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">To</h4>
          <p className="text-xs text-slate-500">Combine direct addresses with people from your CRM. Anyone who appears more than once still gets a single email.</p>
        </div>
        <ManualEmailInput emails={manualEmails} onChange={onManualChange} max={maxManual} existing={existing} />
        <FieldError>{errors.manualEmails}</FieldError>

        <CsvContactsImport contacts={importedContacts} onChange={onImportedChange} />
        <FieldError>{errors.importedContacts}</FieldError>

        <div className="flex items-center gap-3 text-xs text-slate-400" aria-hidden="true">
          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />or choose from your CRM<span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
        </div>

        <RecipientPicker selected={selected} onSelect={onSelect} onUnselect={onUnselect} />
        <FieldError>{errors.recipients}</FieldError>
      </section>

      {/* Always visible summary */}
      <div className="sticky bottom-0 -mx-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-800/95 backdrop-blur px-4 py-3 shadow-sm" aria-live="polite">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
            <EnvelopeIcon className="h-4 w-4" aria-hidden="true" />
            {previewError ? 'Couldn\'t calculate recipients' : loading && !s ? 'Calculating…' : `${(s?.unique ?? 0).toLocaleString()} unique ${s?.unique === 1 ? 'recipient' : 'recipients'}`}
          </span>
          {s && !previewError && (
            <span className="text-slate-600 dark:text-slate-300">
              {s.manual} manual{s.imported ? ` · ${s.imported.toLocaleString()} imported` : ''} · {s.leads.toLocaleString()} {s.leads === 1 ? 'lead' : 'leads'} · {s.investors.toLocaleString()} {s.investors === 1 ? 'investor' : 'investors'}
              {s.duplicatesRemoved > 0 && <span className="text-slate-500"> · {s.duplicatesRemoved} duplicate{s.duplicatesRemoved === 1 ? '' : 's'} removed</span>}
            </span>
          )}
        </div>
        {s && s.excluded > 0 && (
          <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
            {s.excluded} selected {s.excluded === 1 ? 'record' : 'records'} can't be emailed (missing or invalid address, or no longer available) and will be skipped.
          </p>
        )}
        {previewError && <p className="mt-1 text-xs text-red-600">Check your connection. The final recipient list is always worked out again on the server when the broadcast is sent.</p>}
      </div>
    </div>
  );
};

export default RecipientsStep;

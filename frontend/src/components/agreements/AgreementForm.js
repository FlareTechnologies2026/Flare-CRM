import React, { useState } from 'react';
import { ChevronDownIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import { VENDOR_TYPE_LABELS, ENGAGEMENT_LABELS, setPath } from './agreementUtils';

const idOf = (path) => `f-${path.replace(/\./g, '-')}`;
const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

const TITLE_DEFAULTS = { services: 'Vendor Services Agreement', goods: 'Vendor Supply Agreement', both: 'Vendor Services and Supply Agreement' };
const DESIGNATION_DEFAULTS = { proprietorship: 'Proprietor' };

const Field = ({ id, label, required, help, error, children, className = '' }) => (
  <div className={className}>
    <label htmlFor={id} className="label !mb-1 !text-xs">
      {label}
      {required && <span className="text-red-600" aria-hidden="true"> *</span>}
      {required && <span className="sr-only"> (required)</span>}
    </label>
    {children}
    {help && <p id={`${id}-help`} className="mt-1 text-xs text-gray-500 dark:text-gray-400">{help}</p>}
    <div aria-live="polite">{error && <p id={`${id}-err`} className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">⚠ {error}</p>}</div>
  </div>
);

const Section = ({ id, title, hint, open, onToggle, children }) => (
  <section className="rounded-xl border border-gray-200 dark:border-gray-700">
    <h3>
      <button type="button" id={`${id}-btn`} aria-expanded={open} aria-controls={`${id}-panel`} onClick={onToggle}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-gray-900 dark:text-white">
        <span>{title}{hint && <span className="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">{hint}</span>}</span>
        <ChevronDownIcon className={`h-5 w-5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
    </h3>
    <div id={`${id}-panel`} role="region" aria-labelledby={`${id}-btn`} hidden={!open} className="space-y-3 border-t border-gray-200 px-4 py-4 dark:border-gray-700">
      {children}
    </div>
  </section>
);

export const SECTION_OF = (field) => {
  if (field.startsWith('vendor')) return 'vendor';
  if (field.startsWith('scope') && !/specialTerms/.test(field)) return 'scope';
  if (field.startsWith('payment') || field === 'payment') return 'payment';
  if (/nonSolicitation|witnesses|stampPaper|liabilityCap|specialTerms/.test(field)) return 'additional';
  return field.startsWith('agreement') ? 'agreement' : 'vendor';
};

// The five grouped sections of the Generate Agreement form. It only collects values: every rule (what is required, formats,
// dates, money, limits) is decided by the server and arrives as `errors`, keyed by field.
const AgreementForm = ({ form, onChange, errors, touched, onTouch, showAll, open, setOpen, formats }) => {
  const err = (path) => ((showAll || touched.has(path)) ? errors[path] : undefined);
  const val = (path) => get(form, path) ?? '';
  const set = (path, value) => onChange(setPath(form, path, value));
  const touch = (path) => () => onTouch(path);
  const aria = (path, help) => ({ 'aria-invalid': err(path) ? true : undefined, 'aria-describedby': [help ? `${idOf(path)}-help` : '', err(path) ? `${idOf(path)}-err` : ''].filter(Boolean).join(' ') || undefined });

  const text = (path, label, { required, help, type = 'text', max, className, inputMode, placeholder } = {}) => (
    <Field id={idOf(path)} label={label} required={required} help={help} error={err(path)} className={className}>
      <input id={idOf(path)} type={type} inputMode={inputMode} className="input !py-2 !text-sm" value={val(path)} maxLength={max} placeholder={placeholder}
        onChange={(e) => set(path, e.target.value)} onBlur={touch(path)} {...aria(path, help)} />
    </Field>
  );
  const area = (path, label, { required, help, rows = 4, max, className } = {}) => (
    <Field id={idOf(path)} label={label} required={required} help={help} error={err(path)} className={className}>
      <textarea id={idOf(path)} rows={rows} maxLength={max} className="input !py-2 !text-sm" value={val(path)} onChange={(e) => set(path, e.target.value)} onBlur={touch(path)} {...aria(path, help)} />
      {max && <p className="mt-1 text-right text-xs text-gray-400">{String(val(path)).length} / {max}</p>}
    </Field>
  );
  const select = (path, label, options, { required, help, className, onPick } = {}) => (
    <Field id={idOf(path)} label={label} required={required} help={help} error={err(path)} className={className}>
      <select id={idOf(path)} className="input !py-2 !text-sm" value={val(path)} onChange={(e) => (onPick ? onPick(e.target.value) : set(path, e.target.value))} onBlur={touch(path)} {...aria(path, help)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </Field>
  );
  const toggle = (path, label, { help, onPick } = {}) => (
    <div>
      <label className="flex items-start gap-2 text-sm text-gray-800 dark:text-gray-200">
        <input id={idOf(path)} type="checkbox" className="mt-1 h-4 w-4 rounded border-gray-300" checked={!!get(form, path)} onChange={(e) => (onPick ? onPick(e.target.checked) : set(path, e.target.checked))} aria-describedby={help ? `${idOf(path)}-help` : undefined} />
        <span>{label}</span>
      </label>
      {help && <p id={`${idOf(path)}-help`} className="ml-6 text-xs text-gray-500 dark:text-gray-400">{help}</p>}
    </div>
  );
  const toggleSection = (id) => setOpen({ ...open, [id]: !open[id] });
  const row = (children) => <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>;

  const vendorType = form.vendor.type;
  // An individual gets the short agreement. The server decides that and drops the fields that do not apply to an
  // individual; the form only hides them (their values stay here, so switching the type back restores them).
  const individual = vendorType === 'individual';
  const engagement = form.agreement.engagementType;
  const services = engagement === 'services' || engagement === 'both';
  const goods = engagement === 'goods' || engagement === 'both';
  const structure = form.payment.structure;
  const rec = form.payment.recurring;

  const pickVendorType = (type) => {
    let next = setPath(form, 'vendor.type', type);
    const current = form.vendor.signatoryDesignation;
    const known = Object.values(DESIGNATION_DEFAULTS);
    if (!current || known.includes(current)) next = setPath(next, 'vendor.signatoryDesignation', DESIGNATION_DEFAULTS[type] || '');
    onChange(next);
  };
  const pickEngagement = (type) => {
    let next = setPath(form, 'agreement.engagementType', type);
    if (!form.agreement.title || Object.values(TITLE_DEFAULTS).includes(form.agreement.title)) next = setPath(next, 'agreement.title', TITLE_DEFAULTS[type]);
    onChange(next);
  };
  const pickGst = (on) => {
    let next = setPath(form, 'vendor.gstRegistered', on);
    next = setPath(next, 'payment.gstTreatment', on ? 'exclusive' : 'not_applicable');
    next = setPath(next, 'payment.invoiceRequired', on);
    onChange(next);
  };
  const addRow = (path, blank) => set(path, [...get(form, path), blank]);
  const removeRow = (path, i) => set(path, get(form, path).filter((_, n) => n !== i));

  const days = (path, label, opts) => text(path, label, { type: 'number', inputMode: 'numeric', ...opts });
  const fromOptions = [['acceptance', 'written acceptance of the work'], ['invoice', 'receipt of the vendor’s invoice']];

  return (
    <div className="space-y-3">
      <Section id="sec-vendor" title="1. Vendor details" open={open.vendor} onToggle={() => toggleSection('vendor')}>
        {select('vendor.type', 'Vendor type', [['', 'Choose…'], ...Object.entries(VENDOR_TYPE_LABELS)], { required: true, onPick: pickVendorType })}
        {formats?.individual && formats?.enterprise && (
          <p id="vendor-type-hint" className="-mt-2 text-xs text-gray-500 dark:text-gray-400">
            Individual vendors get a shorter agreement ({formats.individual.sections} core sections instead of {formats.enterprise.sections}).
          </p>
        )}
        {text('vendor.name', 'Vendor legal or registered name', { required: true, max: 200, help: 'As on its PAN or registration documents.' })}
        {text('vendor.address.line1', 'Address line 1', { required: true, max: 200 })}
        {text('vendor.address.line2', 'Address line 2', { max: 200 })}
        {row(<>
          {text('vendor.address.city', 'City', { required: true, max: 100 })}
          {text('vendor.address.state', 'State', { required: true, max: 100 })}
          {text('vendor.address.pin', 'PIN code', { required: true, max: 12, inputMode: 'numeric' })}
          {text('vendor.address.country', 'Country', { max: 60 })}
        </>)}
        {vendorType && !individual && text('vendor.contactPerson', 'Contact person', { required: true, max: 120 })}
        {row(<>
          {text('vendor.email', 'Email', { required: true, type: 'email', max: 200 })}
          {text('vendor.phone', 'Phone', { max: 30, type: 'tel' })}
        </>)}
        {text('vendor.pan', 'PAN', { required: true, max: 15, help: 'Needed for tax deduction. Example: ABCDE1234F', placeholder: 'ABCDE1234F' })}
        {toggle('vendor.gstRegistered', 'The vendor is registered for GST', { onPick: pickGst })}
        {form.vendor.gstRegistered && text('vendor.gstin', 'GSTIN', { required: true, max: 20, help: 'The 15-character GST number.' })}
        {(vendorType === 'company' || vendorType === 'llp') && text('vendor.registrationNo', vendorType === 'llp' ? 'LLPIN' : 'CIN', { required: true, max: 30, help: vendorType === 'llp' ? 'Example: AAB-1234' : 'The 21-character company identification number.' })}
        {!individual && toggle('vendor.msme', 'The vendor is a micro or small enterprise registered under Udyam', { help: 'Payment timing is then checked against the 45-day limit.' })}
        {!individual && form.vendor.msme && text('vendor.udyam', 'Udyam registration number', { required: true, max: 30, placeholder: 'UDYAM-XX-00-0000000' })}
        {!individual && row(<>
          {text('vendor.signatoryName', 'Vendor signatory name', { required: true, max: 120, help: 'The person who signs for the vendor.' })}
          {text('vendor.signatoryDesignation', 'Vendor signatory designation', { required: true, max: 120 })}
        </>)}
      </Section>

      <Section id="sec-agreement" title="2. Agreement details" open={open.agreement} onToggle={() => toggleSection('agreement')}>
        {text('agreement.title', 'Agreement title', { required: true, max: 150 })}
        {select('agreement.engagementType', 'What is being bought', Object.entries(ENGAGEMENT_LABELS), { required: true, onPick: pickEngagement })}
        {row(<>
          {text('agreement.effectiveDate', 'Effective date', { required: true, type: 'date', help: 'The agreement date. A past date is allowed, with a warning.' })}
          {text('agreement.commencementDate', 'Work starts on', { type: 'date', help: 'Leave empty to start on the effective date.' })}
        </>)}
        {select('agreement.termType', 'Term', [['fixed', 'Fixed term'], ['ongoing', 'Ongoing until ended']], { required: true })}
        {form.agreement.termType === 'fixed' && (
          <>
            {row(<>
              {days('agreement.durationMonths', 'Duration in months', { help: 'Or give an end date instead.' })}
              {text('agreement.endDate', 'End date', { type: 'date' })}
            </>)}
            {select('agreement.renewalType', 'Renewal', [['none', 'No renewal'], ['written', 'Only by written agreement'], ['auto', 'Renews automatically']])}
            {form.agreement.renewalType === 'auto' && days('agreement.renewalNoticeDays', 'Days of notice to stop renewal', { required: true })}
          </>
        )}
        {text('agreement.placeOfExecution', 'Place of signing', { max: 100, help: 'Printed on the Company’s side of the signature block. If left empty, the letterhead location from the company details is used.' })}
        {days('agreement.terminationNoticeDays', 'Notice days to end the agreement for any reason', { help: 'Either side may end it with this much written notice.' })}
        {!individual && toggle('agreement.subcontracting', 'The vendor may use subcontractors', { help: 'Off means the Company’s written consent is needed first.' })}
        {toggle('agreement.personalData', 'The vendor will handle personal data', { help: 'Adds the data-processing schedule and its fields.' })}
      </Section>

      <Section id="sec-scope" title="3. Scope of work" open={open.scope} onToggle={() => toggleSection('scope')}>
        {area('scope.scope', 'Scope of work', { required: true, rows: 6, max: 8000, help: 'What the vendor will do, in plain words. It becomes Schedule A.' })}
        {services && (
          <fieldset className="space-y-2">
            <legend className="label !mb-1 !text-xs">Deliverables <span className="text-red-600" aria-hidden="true">*</span></legend>
            {err('scope.deliverables') && <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">⚠ {err('scope.deliverables')}</p>}
            {form.scope.deliverables.map((d, i) => (
              <div key={i} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_9rem_auto]">
                {text(`scope.deliverables.${i}.description`, `Deliverable ${i + 1}`, { max: 500 })}
                {text(`scope.deliverables.${i}.dueDate`, 'Due date', { type: 'date' })}
                <button type="button" className="btn btn-ghost !px-2" aria-label={`Remove deliverable ${i + 1}`} onClick={() => removeRow('scope.deliverables', i)} disabled={form.scope.deliverables.length === 1}><TrashIcon className="h-5 w-5" aria-hidden="true" /></button>
              </div>
            ))}
            <button type="button" className="btn btn-secondary !py-1 !text-sm" onClick={() => addRow('scope.deliverables', { description: '', dueDate: '' })} disabled={form.scope.deliverables.length >= 40}><PlusIcon className="mr-1 inline h-4 w-4" aria-hidden="true" />Add deliverable</button>
          </fieldset>
        )}
        {goods && <>
          {area('scope.goodsItems', 'Goods: items and quantities', { required: true, rows: 3, max: 2000 })}
          {text('scope.goodsDelivery', 'Delivery location', { required: true, max: 300 })}
        </>}
        {row(<>
          {days('scope.acceptanceDays', 'Days to accept or reject delivered work', { help: 'Default 7.' })}
          {text('scope.serviceLocation', 'Where or how the work is done', { max: 200 })}
        </>)}
        {toggle('scope.deemedAcceptance', 'Treat work as accepted if the Company does not respond in time', { help: 'Off means only written acceptance counts.' })}
        {area('scope.sla', 'Service levels or performance expectations', { rows: 3, max: 1500 })}
        {form.agreement.personalData && (
          <div className="space-y-3 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
            <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">Schedule C: how personal data is handled</p>
            {area('scope.dpCategories', 'Kinds of personal data', { required: true, rows: 2, max: 1000 })}
            {area('scope.dpPurpose', 'Why it is processed', { required: true, rows: 2, max: 1000 })}
            {text('scope.dpDuration', 'For how long', { required: true, max: 300 })}
            {area('scope.dpSecurity', 'Security measures', { required: true, rows: 2, max: 1500 })}
          </div>
        )}
      </Section>

      <Section id="sec-payment" title="4. Commercial and payment" open={open.payment} onToggle={() => toggleSection('payment')}>
        {err('payment') && <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">⚠ {err('payment')}</p>}
        {select('payment.structure', 'How the vendor is paid', [['one-time', 'One-time payment'], ['recurring', 'Recurring payments'], ['milestone', 'By milestone']], { required: true })}
        {structure === 'one-time' && (
          <>
            {text('payment.oneTime.amount', 'Total amount (₹)', { required: true, inputMode: 'decimal', help: 'In rupees, for example 125000 or 125000.50.' })}
            {select('payment.oneTime.timingType', 'Paid', [['days', 'Within a number of days'], ['date', 'On a fixed date']])}
            {form.payment.oneTime.timingType === 'date'
              ? text('payment.oneTime.date', 'Payment date', { required: true, type: 'date' })
              : row(<>{days('payment.oneTime.days', 'Days', { required: true })}{select('payment.oneTime.from', 'Counted from', fromOptions)}</>)}
          </>
        )}
        {structure === 'recurring' && (
          <>
            {row(<>
              {text('payment.recurring.amount', 'Amount per period (₹)', { required: true, inputMode: 'decimal' })}
              {select('payment.recurring.frequency', 'How often', [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['other', 'Other']])}
            </>)}
            {rec.frequency === 'other' && text('payment.recurring.frequencyText', 'Describe the period', { required: true, max: 40, help: 'For example: fortnight' })}
            {select('payment.recurring.basis', 'Paid for', [['unspecified', 'Not specified'], ['preceding', 'The preceding period'], ['same', 'The same period'], ['advance', 'In advance']])}
            {select('payment.recurring.timingType', 'Paid', [['window', 'Between two days of each month'], ['days', 'Within a number of days']])}
            {rec.timingType === 'window' ? (
              <>
                {row(<>
                  {days('payment.recurring.fromDay', 'From day', { required: true, help: 'Day 1 to 28.' })}
                  {!rec.toLast && days('payment.recurring.toDay', 'To day (included)', { required: true, help: 'Day 1 to 28, not before the first day.' })}
                </>)}
                {toggle('payment.recurring.toLast', 'Until the last day of the month')}
              </>
            ) : row(<>{days('payment.recurring.days', 'Days', { required: true })}{select('payment.recurring.from', 'Counted from', fromOptions)}</>)}
            {row(<>
              {days('payment.recurring.periods', 'Number of payments (optional)')}
              {text('payment.recurring.total', 'Total contract value (₹, optional)', { inputMode: 'decimal' })}
            </>)}
            {toggle('payment.recurring.proRata', 'Reduce the fee pro rata for a part month', { help: 'Off means a part month is paid at the full fee.' })}
          </>
        )}
        {structure === 'milestone' && (
          <fieldset className="space-y-2">
            <legend className="label !mb-1 !text-xs">Milestones <span className="text-red-600" aria-hidden="true">*</span></legend>
            {err('payment.milestones') && <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">⚠ {err('payment.milestones')}</p>}
            {form.payment.milestones.map((m, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                <div className="flex items-center justify-between"><span className="text-xs font-semibold">Milestone {i + 1}</span>
                  <button type="button" className="btn btn-ghost !px-2" aria-label={`Remove milestone ${i + 1}`} onClick={() => removeRow('payment.milestones', i)} disabled={form.payment.milestones.length === 1}><TrashIcon className="h-4 w-4" aria-hidden="true" /></button></div>
                {text(`payment.milestones.${i}.title`, 'Title', { required: true, max: 150 })}
                {text(`payment.milestones.${i}.description`, 'Description', { max: 600 })}
                {row(<>
                  {text(`payment.milestones.${i}.dueDate`, 'Due date', { type: 'date' })}
                  {text(`payment.milestones.${i}.amount`, 'Amount (₹)', { required: true, inputMode: 'decimal' })}
                </>)}
              </div>
            ))}
            <button type="button" className="btn btn-secondary !py-1 !text-sm" onClick={() => addRow('payment.milestones', { title: '', description: '', dueDate: '', amount: '' })} disabled={form.payment.milestones.length >= 40}><PlusIcon className="mr-1 inline h-4 w-4" aria-hidden="true" />Add milestone</button>
            {days('payment.milestoneDays', 'Days to pay after the Company accepts a milestone', { required: true })}
          </fieldset>
        )}
        {select('payment.gstTreatment', 'GST', [['not_applicable', 'No GST charged'], ['exclusive', 'Fee excludes GST (added on top)'], ['inclusive', 'Fee includes GST']], { required: true })}
        {toggle('payment.invoiceRequired', 'The vendor must send a tax invoice for each payment')}
        {toggle('payment.expensesReimbursable', 'Reimburse the vendor’s expenses', { help: 'Only with prior written approval and receipts.' })}
        {form.payment.expensesReimbursable && area('payment.expenseConditions', 'Conditions for expenses', { rows: 2, max: 1000 })}
        {area('payment.additionalConditions', 'Extra payment conditions', { rows: 2, max: 1500, help: 'Added after the generated payment wording. It cannot replace it.' })}
      </Section>

      <Section id="sec-additional" title="5. Additional terms" hint="optional" open={open.additional} onToggle={() => toggleSection('additional')}>
        {toggle('agreement.nonSolicitation', 'Add a non-solicitation clause', { help: 'Covers the term plus a short period. Ask counsel before using it.' })}
        {toggle('agreement.witnesses', 'Add witness lines to the signature page')}
        {toggle('agreement.stampPaper', 'Add a line saying it is to be signed on stamp paper', { help: 'No stamp-duty amount is printed. Check the rules of the State where it is signed.' })}
        {!individual && select('agreement.liabilityCapType', 'Limit on each side’s liability', [['default', 'Fees paid or payable in the 12 months before the claim'], ['custom', 'A fixed amount']])}
        {!individual && form.agreement.liabilityCapType === 'custom' && text('agreement.liabilityCap', 'Liability limit (₹)', { required: true, inputMode: 'decimal' })}
        {area('scope.specialTerms', 'Special terms (Schedule D)', { rows: 4, max: 4000, help: 'Needs legal review. They apply with the clauses and prevail over one only if they say so and name it.' })}
      </Section>
    </div>
  );
};

export default AgreementForm;

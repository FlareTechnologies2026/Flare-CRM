import React, { useMemo, useState } from 'react';
import EntityTypeSwitch from './EntityTypeSwitch';
import { CategoryRadio } from './CategoryBadge';
import { Field, describe, OwnerPicker, FollowUpPicker, SectionHeading, ErrorSummary } from './LeadUi';
import { LEAD_SOURCES, todayKey } from '../../utils/leadFormat';

const FIELD_LABELS = {
  category: 'Category', firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Phone', linkedinUrl: 'LinkedIn',
  company: 'Company', source: 'Source', servicesInterested: 'Services', expectedCloseDate: 'Expected close date',
  assignedTo: 'Owner', nextFollowUpDate: 'Next follow-up date', _contact: 'Contact', _form: 'Lead'
};

const PHONE_RE = /^\+?[\d\s\-()]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const emptyLead = (me) => ({
  entityType: 'individual', category: '', firstName: '', lastName: '', email: '', phone: '', linkedinUrl: '', company: '', jobTitle: '',
  source: '', priority: 'medium', servicesInterested: [], expectedCloseDate: '', assignedTo: me ? (me._id || me.id || '') : '',
  nextFollowUpDate: '', companySize: '', industry: '', website: '', requirements: ''
});

export const leadToForm = (lead) => ({
  entityType: lead.entityType || 'individual',
  category: lead.category || '',
  firstName: lead.firstName || '', lastName: lead.lastName || '', email: lead.email || '', phone: lead.phone || '',
  linkedinUrl: lead.linkedinUrl || '', company: lead.company || '', jobTitle: lead.jobTitle || '',
  source: lead.source || '', priority: lead.priority || 'medium',
  servicesInterested: (lead.servicesInterested || []).map((s) => s._id || s),
  expectedCloseDate: lead.expectedCloseDate || '',
  assignedTo: (lead.assignedTo && (lead.assignedTo._id || lead.assignedTo)) || '',
  nextFollowUpDate: lead.nextFollowUpDate || '',
  companySize: lead.companySize || '', industry: lead.industry || '', website: lead.website || '', requirements: lead.requirements || ''
});

// Client-side checks that mirror the server's rules, so the person sees problems next to the field.
// `original` is the saved lead when editing: an untouched legacy value is never reported as a new problem.
export function validateLeadForm(v, { mode, original } = {}) {
  const e = {};
  const today = todayKey();
  const unchanged = (field) => mode === 'edit' && original && (original[field] || '') === (v[field] || '');
  if (!v.category) e.category = 'Choose a lead category';
  if (v.entityType !== 'company') {
    if (!v.firstName.trim()) e.firstName = 'Enter a first name';
    if (!v.lastName.trim()) e.lastName = 'Enter a last name';
  }
  if (!v.company.trim()) e.company = v.entityType === 'company' ? 'Enter the company name' : 'Enter the company';
  if (!v.email.trim()) e.email = 'Enter an email address';
  else if (!EMAIL_RE.test(v.email.trim())) e.email = 'Enter a valid email address';
  const phone = v.phone.trim();
  if (phone) {
    const digits = phone.replace(/\D/g, '').length;
    if (!PHONE_RE.test(phone) || digits < 7 || digits > 15) e.phone = 'Use 7 to 15 digits (spaces, hyphens, brackets and a leading + are fine)';
  }
  const li = v.linkedinUrl.trim();
  if (li) {
    try {
      const host = new URL(/^https?:\/\//i.test(li) ? li : `https://${li}`).hostname.toLowerCase();
      if (!(host === 'linkedin.com' || host.endsWith('.linkedin.com'))) e.linkedinUrl = 'This must be a linkedin.com link';
    } catch (err) { e.linkedinUrl = 'Enter a valid LinkedIn link'; }
  }
  if (!phone && !li && !(mode === 'edit' && original && !original.phone && !original.linkedinUrl)) {
    e._contact = 'Add a phone number or a LinkedIn link';
  }
  if (!v.source) e.source = 'Choose where this lead came from';
  if (!v.servicesInterested.length) e.servicesInterested = 'Choose at least one service';
  if (!v.assignedTo) e.assignedTo = 'Choose an owner';
  if (!v.expectedCloseDate) e.expectedCloseDate = 'Choose the expected close date';
  else if (v.expectedCloseDate < today && !unchanged('expectedCloseDate')) e.expectedCloseDate = 'The expected close date cannot be in the past';
  if (!v.nextFollowUpDate) e.nextFollowUpDate = 'Choose the next follow-up date';
  else if (v.nextFollowUpDate < today && !unchanged('nextFollowUpDate')) e.nextFollowUpDate = 'The follow-up date cannot be in the past';
  return e;
}

// Create and edit share this form: grouped sections, validation on blur and on submit, values kept on error,
// and server errors shown next to the right field.
const LeadForm = ({ mode = 'create', initial, original, services = [], me, onSubmit, onCancel, canReassign = true, reassignNote, submitLabel }) => {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [touched, setTouched] = useState({});
  const [saving, setSaving] = useState(false);
  const company = values.entityType === 'company';

  const set = (patch) => setValues((prev) => ({ ...prev, ...patch }));
  const change = (field) => (e) => set({ [field]: e.target.value });
  const blur = (field) => () => {
    setTouched((t) => ({ ...t, [field]: true }));
    const all = validateLeadForm(values, { mode, original });
    setErrors((prev) => ({ ...prev, [field]: all[field], ...(field === 'phone' || field === 'linkedinUrl' ? { _contact: all._contact } : {}) }));
  };
  const visible = useMemo(() => errors, [errors]);
  const err = (field) => (touched[field] || touched._submit ? visible[field] : undefined);

  const toggleService = (id) => set({
    servicesInterested: values.servicesInterested.includes(id) ? values.servicesInterested.filter((x) => x !== id) : [...values.servicesInterested, id]
  });

  const submit = async (e) => {
    e.preventDefault();
    const found = validateLeadForm(values, { mode, original });
    setTouched({ ...Object.fromEntries(Object.keys(found).map((k) => [k, true])), _submit: true });
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      const body = { ...values };
      if (company) { delete body.firstName; delete body.lastName; delete body.jobTitle; }
      if (mode === 'create') {
        ['phone', 'linkedinUrl', 'jobTitle', 'companySize', 'industry', 'website', 'requirements'].forEach((k) => { if (!body[k]) delete body[k]; });
      } else {
        delete body.entityType; // fixed after creation
        if (!canReassign) delete body.assignedTo;
        if (!body.companySize) delete body.companySize;
      }
      body.phone = body.phone ? body.phone.trim() : body.phone;
      await onSubmit(body);
    } catch (error) {
      const next = {};
      (error.response?.data?.errors || []).forEach((x) => { next[x.field || '_form'] = x.message; });
      if (!Object.keys(next).length) next._form = error.response?.data?.message || 'Could not save the lead';
      setErrors(next);
      setTouched((t) => ({ ...t, ...Object.fromEntries(Object.keys(next).map((k) => [k, true])), _submit: true }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <ErrorSummary errors={touched._submit ? errors : {}} labels={FIELD_LABELS} />

      <section aria-labelledby="lf-contact">
        <SectionHeading id="lf-contact">1. Contact</SectionHeading>
        <div className="space-y-4">
          {mode === 'create' && (
            <div>
              <span className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">This lead is a</span>
              <EntityTypeSwitch value={values.entityType} onChange={(v) => set({ entityType: v })} label="Lead is an individual or a company" />
              {company && <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">A company lead is just the organisation, with no contact person.</p>}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {!company && (
              <>
                <Field id="firstName" label="First name" required error={err('firstName')}>
                  <input {...describe('firstName', { error: err('firstName') })} type="text" autoComplete="off" value={values.firstName} onChange={change('firstName')} onBlur={blur('firstName')} className="input" />
                </Field>
                <Field id="lastName" label="Last name" required error={err('lastName')}>
                  <input {...describe('lastName', { error: err('lastName') })} type="text" autoComplete="off" value={values.lastName} onChange={change('lastName')} onBlur={blur('lastName')} className="input" />
                </Field>
              </>
            )}
            <Field id="company" label={company ? 'Company name' : 'Company'} required error={err('company')} className={company ? 'sm:col-span-2' : ''}>
              <input {...describe('company', { error: err('company') })} type="text" value={values.company} onChange={change('company')} onBlur={blur('company')} className="input" />
            </Field>
            {!company && (
              <Field id="jobTitle" label="Job title">
                <input id="jobTitle" type="text" value={values.jobTitle} onChange={change('jobTitle')} className="input" />
              </Field>
            )}
            <Field id="email" label="Email" required error={err('email')} className="sm:col-span-2">
              <input {...describe('email', { error: err('email') })} type="email" value={values.email} onChange={change('email')} onBlur={blur('email')} className="input" />
            </Field>
            <Field id="phone" label="Phone" error={err('phone')} hint="Phone or LinkedIn is required">
              <input {...describe('phone', { error: err('phone'), hint: true })} type="tel" value={values.phone} onChange={change('phone')} onBlur={blur('phone')} className="input" placeholder="+91 98765 43210" />
            </Field>
            <Field id="linkedinUrl" label="LinkedIn" error={err('linkedinUrl')} hint="Phone or LinkedIn is required">
              <input {...describe('linkedinUrl', { error: err('linkedinUrl'), hint: true })} type="url" value={values.linkedinUrl} onChange={change('linkedinUrl')} onBlur={blur('linkedinUrl')} className="input" placeholder="linkedin.com/in/name" />
            </Field>
          </div>
          {(err('_contact') || errors._contact) && touched._submit && (
            <p id="_contact" role="alert" className="text-sm text-red-700 dark:text-red-400">{errors._contact}</p>
          )}
        </div>
      </section>

      <section aria-labelledby="lf-deal">
        <SectionHeading id="lf-deal">2. Deal</SectionHeading>
        <div className="space-y-4">
          <div id="category">
            <CategoryRadio value={values.category} onChange={(v) => { set({ category: v }); setErrors((p) => ({ ...p, category: undefined })); }} error={err('category')} name="lead-category" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field id="source" label="Source" required error={err('source')}>
              <select {...describe('source', { error: err('source') })} value={values.source} onChange={change('source')} onBlur={blur('source')} className="input">
                <option value="">Choose a source</option>
                {LEAD_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Field>
            <Field id="priority" label="Priority">
              <select id="priority" value={values.priority} onChange={change('priority')} className="input">
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </Field>
          </div>
          <fieldset id="servicesInterested" aria-describedby={err('servicesInterested') ? 'servicesInterested-error' : undefined}>
            <legend className="mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Services interested <span className="text-red-600 dark:text-red-400" aria-hidden="true">*</span><span className="sr-only"> (choose at least one)</span></legend>
            <div className="flex flex-wrap gap-2">
              {services.length === 0 && <p className="text-sm text-gray-600 dark:text-gray-400">No services have been set up yet.</p>}
              {services.map((service) => {
                const on = values.servicesInterested.includes(service._id);
                return (
                  <button
                    key={service._id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => { toggleService(service._id); setTouched((t) => ({ ...t, servicesInterested: true })); }}
                    className={`min-h-[36px] rounded-full border px-4 text-sm font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                      on ? 'border-ink bg-ink text-white shadow-pill dark:border-white dark:bg-white dark:text-ink' : 'border-ink-line bg-white/80 text-ink hover:-translate-y-0.5 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                    }`}
                  >
                    {service.name}
                  </button>
                );
              })}
            </div>
            {err('servicesInterested') && <p id="servicesInterested-error" role="alert" className="ml-3 mt-1 text-sm text-red-700 dark:text-red-400">{errors.servicesInterested}</p>}
          </fieldset>
          <Field id="expectedCloseDate" label="Expected close date" required error={err('expectedCloseDate')}>
            <input {...describe('expectedCloseDate', { error: err('expectedCloseDate') })} type="date" min={todayKey()} value={values.expectedCloseDate} onChange={change('expectedCloseDate')} onBlur={blur('expectedCloseDate')} className="input sm:max-w-xs" />
          </Field>
          {mode === 'edit' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field id="companySize" label="Company size">
                <select id="companySize" value={values.companySize} onChange={change('companySize')} className="input">
                  <option value="">Not set</option>
                  {['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'].map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </Field>
              <Field id="industry" label="Industry"><input id="industry" type="text" value={values.industry} onChange={change('industry')} className="input" /></Field>
              <Field id="website" label="Website" className="sm:col-span-2"><input id="website" type="text" value={values.website} onChange={change('website')} className="input" /></Field>
              <Field id="requirements" label="Requirements" className="sm:col-span-2"><textarea id="requirements" rows={3} value={values.requirements} onChange={change('requirements')} className="input" /></Field>
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="lf-owner">
        <SectionHeading id="lf-owner">3. Ownership &amp; follow-up</SectionHeading>
        <div className="space-y-4">
          <OwnerPicker id="assignedTo" value={values.assignedTo} onChange={(v) => { set({ assignedTo: v }); setErrors((p) => ({ ...p, assignedTo: undefined })); }} error={err('assignedTo')} me={canReassign ? me : null} disabled={!canReassign} hint={!canReassign ? reassignNote : undefined} />
          <FollowUpPicker id="nextFollowUpDate" value={values.nextFollowUpDate} onChange={(v) => { set({ nextFollowUpDate: v }); setErrors((p) => ({ ...p, nextFollowUpDate: undefined })); }} error={err('nextFollowUpDate')} />
        </div>
      </section>

      {errors._form && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{errors._form}</p>}

      <div className="grid grid-cols-2 gap-3 pt-2 sm:ml-auto sm:max-w-md">
        <button type="button" onClick={onCancel} className="btn btn-secondary w-full !py-3">Cancel</button>
        <button type="submit" disabled={saving} className="btn btn-primary w-full !py-3">{saving ? 'Saving...' : submitLabel || (mode === 'create' ? 'Create lead' : 'Save changes')}</button>
      </div>
    </form>
  );
};

export default LeadForm;

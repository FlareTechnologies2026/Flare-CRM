import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckIcon } from '@heroicons/react/24/outline';
import Modal from '../common/Modal';
import { leaveAPI } from '../../services/api';
import { REASON_LABEL, RULES, dayWord, errorMessage, monthLabel, todayKey } from './leaveUtils';

const MIN_REASON = { monthly_paid: 5, longer: 30 };
const empty = { startDate: '', endDate: '', reason: '', category: '', reasonCategory: '' };
const MAX_FILES = 3;

// A square tick box for the leave type. The choices are exclusive: ticking one clears the other.
const Choice = ({ value, label, checked, onChange }) => (
  <label className="flex cursor-pointer items-center gap-2.5 text-sm text-gray-900 dark:text-white">
    <span className="relative flex h-5 w-5 flex-shrink-0">
      <input type="checkbox" name="leave-category" value={value} checked={checked} onChange={onChange}
        className="peer h-5 w-5 cursor-pointer appearance-none rounded-[5px] border border-slate-400 bg-transparent transition-colors checked:border-ink checked:bg-ink checked:bg-none focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-white/40 dark:checked:border-white dark:checked:bg-white" />
      <CheckIcon aria-hidden="true" strokeWidth={3} className="pointer-events-none absolute inset-0 m-auto h-3.5 w-3.5 text-white opacity-0 transition-opacity peer-checked:opacity-100 dark:text-ink" />
    </span>
    {label}
  </label>
);

// One form, two workflows: only the fields and wording of the chosen one are shown. Day count, allowance impact and
// overlaps come from the server preview (the same checks the submit enforces).
const ApplyLeaveModal = ({ isOpen, leaveType, policy, onClose, onDone, onSwitchToLonger }) => {
  const longer = leaveType === 'longer';
  const bankOn = !!policy?.bankStartMonth;
  // From the category rules start month: paid sick leave (resets monthly) or unpaid leave, replacing "Sick / Paid".
  const catOn = bankOn && !!policy?.categoryRulesStartMonth;
  const [form, setForm] = useState(empty);
  const [files, setFiles] = useState([]);
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [done, setDone] = useState(false);
  const seq = useRef(0);

  // Reset only when the modal opens, so switching to the longer flow keeps the dates already entered.
  useEffect(() => { if (isOpen) { setForm({ ...empty, startDate: todayKey(), endDate: todayKey() }); setFiles([]); setPreview(null); setSubmitError(''); setDone(false); } }, [isOpen]);

  // Before the leave bank, only a regular request chooses between paid (no category) and unpaid
  const category = !bankOn && longer ? '' : form.category;

  useEffect(() => {
    if (!isOpen || !form.startDate || !form.endDate) { setPreview(null); return undefined; }
    const mine = ++seq.current;
    setChecking(true);
    const timer = setTimeout(async () => {
      try {
        const res = await leaveAPI.preview({ leaveType, startDate: form.startDate, endDate: form.endDate, ...((catOn || !bankOn) && category ? { category } : {}), ...(longer && form.reasonCategory ? { reasonCategory: form.reasonCategory } : {}) });
        if (mine === seq.current) setPreview(res.data.data);
      } catch (e) {
        if (mine === seq.current) setPreview({ errors: [{ code: 'PREVIEW', message: errorMessage(e, 'Could not check these dates') }], ok: false });
      } finally {
        if (mine === seq.current) setChecking(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [isOpen, leaveType, longer, catOn, bankOn, category, form.startDate, form.endDate, form.reasonCategory]);

  const set = (key) => (e) => { setSubmitError(''); setForm((f) => ({ ...f, [key]: e.target.value })); };
  // Moving the first day past the last day carries the last day along
  const setStart = (e) => {
    const startDate = e.target.value;
    setSubmitError('');
    setForm((f) => ({ ...f, startDate, endDate: f.endDate && f.endDate < startDate ? startDate : f.endDate }));
  };
  const reasonLen = form.reason.trim().length;
  const reasonOk = reasonLen >= MIN_REASON[leaveType];
  const needDocs = !!(bankOn && longer && preview?.documentation?.required);
  const needsLonger = !!preview?.errors?.some((er) => er.code === 'USE_LONGER_LEAVE');
  const choicesOk = !bankOn || (!!form.category && (!longer || !!form.reasonCategory));
  const canSubmit = !submitting && !checking && preview && preview.ok && reasonOk && choicesOk && (!needDocs || files.length > 0);

  const pickFiles = (e) => { setSubmitError(''); setFiles(Array.from(e.target.files || []).slice(0, MAX_FILES)); };

  const submit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const fields = {
        leaveType, startDate: form.startDate, endDate: form.endDate, reason: form.reason.trim(),
        ...(category ? { category } : {}),
        ...(longer && form.reasonCategory ? { reasonCategory: form.reasonCategory } : {})
      };
      if (needDocs && files.length) {
        const body = new FormData(); // multipart only when there are files
        Object.entries(fields).forEach(([k, v]) => body.append(k, v));
        files.forEach((f) => body.append('documents', f));
        await leaveAPI.apply(body);
      } else {
        await leaveAPI.apply(fields);
      }
      toast.success(longer ? 'Longer leave application submitted' : 'Leave request submitted');
      setDone(true);
      onDone();
    } catch (err) {
      setSubmitError(errorMessage(err, 'Could not submit. Your details are still here; please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const title = longer ? 'Apply for longer leave' : 'Request regular leave';

  if (done) {
    return (
      <Modal clear isOpen={isOpen} onClose={onClose} title="Submitted" size="md">
        <div className="sharp-controls space-y-4" role="status">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {longer
              ? 'Your application has been sent to the CEO and the administrators. It stays pending until an administrator decides it in the CRM, and you will get an email with the decision.'
              : 'Your request is waiting for an administrator to review it. You will get an email with the decision.'}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400">You can follow it, or cancel it while it is pending, under My requests.</p>
          <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={onClose}>Done</button></div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal clear isOpen={isOpen} onClose={submitting ? () => {} : onClose} title={title} size="md">
      <form onSubmit={submit} className="sharp-controls space-y-4" noValidate>
        <p className="text-sm text-gray-600 dark:text-gray-400">{longer ? RULES.longer(policy) : RULES.regular(policy)}</p>

        {bankOn && (
          <fieldset>
            <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Type of leave <span className="text-red-500" aria-hidden="true">*</span></legend>
            <div className="flex gap-4">
              {(catOn ? [['sick', 'Paid sick leave'], ['unpaid', 'Unpaid leave (loss of pay)']] : [['sick', 'Sick leave'], ['paid', 'Paid leave']]).map(([value, label]) => (
                <Choice key={value} value={value} label={label} checked={form.category === value} onChange={set('category')} />
              ))}
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {!catOn && 'Sick and paid leave both come from the same leave balance.'}
              {catOn && form.category === 'sick' && `Paid sick leave is ${dayWord(policy.sickMonthlyDays ?? 2)} a month, for your own illness or medical need. Unused days do not carry forward.`}
              {catOn && form.category === 'unpaid' && 'No balance is used; this leave is unpaid (loss of pay).'}
              {catOn && !form.category && 'Paid sick leave uses your monthly sick days. Any other leave is unpaid (loss of pay).'}
            </p>
          </fieldset>
        )}

        {!bankOn && !longer && (
          <fieldset>
            <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Type of leave</legend>
            <div className="flex flex-wrap gap-4">
              {[['', `Paid leave (${dayWord(policy?.regularAllowanceDays ?? 2)} a month)`], ['unpaid', 'Unpaid leave']].map(([value, label]) => (
                <Choice key={label} value={value} label={label} checked={form.category === value} onChange={set('category')} />
              ))}
            </div>
          </fieldset>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="leave-start" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">First day <span className="text-red-500" aria-hidden="true">*</span></label>
            <input id="leave-start" type="date" className="input" min={todayKey()} value={form.startDate} onChange={setStart} required aria-required="true" />
          </div>
          <div>
            <label htmlFor="leave-end" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Last day <span className="text-red-500" aria-hidden="true">*</span></label>
            <input id="leave-end" type="date" className="input" min={form.startDate || todayKey()} value={form.endDate} onChange={set('endDate')} required aria-required="true" />
          </div>
        </div>

        <div aria-live="polite" className="min-h-[2.5rem] text-sm">
          {checking && <p className="text-gray-500 dark:text-gray-400">Checking these dates…</p>}
          {!checking && preview && preview.days > 0 && (
            <p className="text-gray-900 dark:text-white">
              <strong>{dayWord(preview.days)}</strong> of leave (Sundays and company holidays are not counted).
              {(!longer || catOn) && !(catOn && form.category !== 'sick') && preview.ok && preview.allowance && preview.allowance.map((a) => (
                <span key={a.month} className="block text-gray-600 dark:text-gray-400">
                  {monthLabel(a.month)}: {a.used} approved, {a.reserved} waiting, this request {dayWord(a.requested)}, {Math.max(0, a.afterRemaining)} left afterwards.
                </span>
              ))}
            </p>
          )}
          {!checking && preview && catOn && preview.unpaid && preview.days > 0 && (
            <p className="text-gray-600 dark:text-gray-400">{preview.unpaid.message}</p>
          )}
          {!checking && preview && preview.bank && preview.bank.active && preview.days > 0 && !(catOn && preview.unpaid) && (
            <p className="text-gray-600 dark:text-gray-400">
              {catOn
                ? `Paid sick leave left this month: ${dayWord(preview.bank.available)}${form.category === 'sick' ? `, ${dayWord(preview.bank.availableAfter)} after this request` : ''}.`
                : `Leave balance: ${dayWord(preview.bank.available)} available, ${dayWord(preview.bank.availableAfter)} after this request.`}
            </p>
          )}
          {!checking && preview && preview.warnings && preview.warnings.map((w) => (
            <p key={w.code} className="text-amber-700 dark:text-amber-400"><span aria-hidden="true">! </span>{w.message}</p>
          ))}
          {!checking && preview && preview.errors && preview.errors.map((er) => (
            <p key={er.code + er.message} className="text-red-700 dark:text-red-400" role="alert"><span aria-hidden="true">✕ </span>{er.message}</p>
          ))}
          {!checking && needsLonger && !longer && onSwitchToLonger && (
            <button type="button" className="btn btn-secondary mt-2" onClick={onSwitchToLonger}>Apply for longer leave instead</button>
          )}
        </div>

        {bankOn && longer && (
          <div>
            <label htmlFor="leave-reason-type" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Reason type <span className="text-red-500" aria-hidden="true">*</span></label>
            <select id="leave-reason-type" className="input" value={form.reasonCategory} onChange={set('reasonCategory')} required aria-required="true">
              <option value="">Choose…</option>
              {Object.entries(REASON_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        )}

        {needDocs && (
          <div>
            <label htmlFor="leave-docs" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Supporting document <span className="text-red-500" aria-hidden="true">*</span></label>
            <p className="mb-1 text-xs text-gray-600 dark:text-gray-400">{preview.documentation.reason}</p>
            <input id="leave-docs" type="file" multiple accept="application/pdf,image/jpeg,image/png" className="input" onChange={pickFiles} aria-required="true" />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">PDF, JPG or PNG, up to {MAX_FILES} files. {files.length ? `${files.length} selected.` : 'None selected yet.'}</p>
          </div>
        )}

        <div>
          <label htmlFor="leave-reason" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {longer ? 'Why do you need this leave?' : 'Reason'} <span className="text-red-500" aria-hidden="true">*</span>
          </label>
          <textarea id="leave-reason" rows={longer ? 4 : 2} maxLength={500} className="input" value={form.reason} onChange={set('reason')} required aria-required="true"
            aria-describedby="leave-reason-help" />
          <p id="leave-reason-help" className={`mt-1 text-xs ${reasonOk || reasonLen === 0 ? 'text-gray-500 dark:text-gray-400' : 'text-red-600 dark:text-red-400'}`}>
            {longer ? 'A formal application needs a meaningful explanation (at least 30 characters).' : 'At least 5 characters.'} {reasonLen}/500
          </p>
        </div>

        {submitError && <p className="rounded-2xl bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">{submitError}</p>}

        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>{submitting ? 'Submitting…' : longer ? 'Submit application' : 'Submit request'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default ApplyLeaveModal;

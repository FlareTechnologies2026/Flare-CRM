import React, { useEffect, useRef, useState } from 'react';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import Modal from '../common/Modal';
import { expenseAPI } from '../../services/api';
import { BUDGET_STATE, canManageAll, errorMessage, formatINR, monthOf, personName, prepareReceipt, todayInput } from './expenseUtils';
import { formatDate } from '../../utils/dateUtils';

const emptyForm = (user) => ({ description: '', amount: '', category: 'Miscellaneous', remarks: '', paidBy: user?._id || '', date: todayInput() });

// Add / edit an expense. Every entered value is kept when the server rejects the save (limit, validation, permission).
const ExpenseFormModal = ({ isOpen, expense, user, users, categories, onClose, onSaved }) => {
  const editing = !!expense;
  const [form, setForm] = useState(emptyForm(user));
  const [file, setFile] = useState(null);
  const [fileNote, setFileNote] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null); // { message, code }
  const [submitting, setSubmitting] = useState(false);
  const [hint, setHint] = useState(null);
  const firstField = useRef(null);
  const allowOthers = canManageAll(user);

  useEffect(() => {
    if (!isOpen) return;
    setFile(null); setFileNote(''); setFieldErrors({}); setFormError(null);
    setForm(expense ? {
      description: expense.description,
      amount: expense.amount,
      category: expense.category,
      remarks: expense.remarks || '',
      paidBy: expense.paidBy?._id || '',
      date: formatDate(expense.date, 'yyyy-MM-dd')
    } : emptyForm(user));
  }, [isOpen, expense, user]);

  // Budget hint for the selected category and the month of the selected date (informational; the server enforces it)
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    expenseAPI.getBudgets({ month: monthOf(form.date) })
      .then((res) => { if (!cancelled) setHint(res.data.data); })
      .catch(() => { if (!cancelled) setHint(null); });
    return () => { cancelled = true; };
  }, [isOpen, form.date, formError]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const budget = hint?.categories?.find((c) => c.category === form.category);

  const onFile = async (e) => {
    const picked = e.target.files[0];
    setFileNote('');
    if (!picked) { setFile(null); return; }
    const out = await prepareReceipt(picked);
    if (out.error) {
      setFieldErrors((f) => ({ ...f, receipt: out.error }));
      e.target.value = '';
      setFile(null);
      return;
    }
    setFieldErrors((f) => ({ ...f, receipt: undefined }));
    setFile(out.file);
    if (out.resized) setFileNote('The image was resized to fit the 2 MB limit.');
  };

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.description.trim()) errs.description = 'Add a description';
    const amount = parseFloat(form.amount);
    if (!(amount >= 0.01)) errs.amount = 'Enter an amount of at least ₹0.01';
    if (amount > 1000000) errs.amount = 'The maximum for one expense is ₹10,00,000';
    if (!form.paidBy) errs.paidBy = 'Choose who paid';
    if (!file && !(editing && expense.receipt?.hasReceipt)) errs.receipt = 'Attach a receipt (PDF, JPG or PNG)';
    setFieldErrors(errs);
    setFormError(null);
    if (Object.keys(errs).length) return;

    const fd = new FormData();
    fd.append('description', form.description.trim());
    fd.append('amount', amount);
    fd.append('category', form.category);
    fd.append('remarks', form.remarks || '');
    if (allowOthers || !editing) fd.append('paidBy', form.paidBy);
    fd.append('date', form.date);
    if (file) fd.append('receipt', file);

    try {
      setSubmitting(true);
      if (editing) await expenseAPI.update(expense._id, fd);
      else await expenseAPI.create(fd);
      onSaved(editing ? 'Expense updated' : 'Expense added');
    } catch (err) {
      const data = err.response?.data;
      if (Array.isArray(data?.errors)) {
        setFieldErrors(Object.fromEntries(data.errors.map((x) => [x.field, x.message])));
      }
      setFormError({ message: errorMessage(err, 'Failed to save the expense'), code: data?.code });
    } finally {
      setSubmitting(false);
    }
  };

  const err = (name) => fieldErrors[name] && <p id={`err-${name}`} className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">{fieldErrors[name]}</p>;
  const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

  return (
    <Modal isOpen={isOpen} onClose={submitting ? () => {} : onClose} title={editing ? 'Edit expense' : 'Add expense'} size="lg">
      <form onSubmit={submit} className="space-y-4" noValidate>
        {formError && (
          <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-900/20 p-3" role="alert">
            <ExclamationTriangleIcon className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0" aria-hidden="true" />
            <div className="text-sm text-amber-800 dark:text-amber-300">
              <p>{formError.message}</p>
              <p className="mt-1 text-xs">Nothing was saved. Your entries are still here, so you can adjust the amount, date or category and try again.</p>
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="exp-description" className={label}>Description <span className="text-red-500">*</span></label>
            <input id="exp-description" ref={firstField} type="text" maxLength={200} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="e.g. Cab to client office" className="input" aria-invalid={!!fieldErrors.description} aria-describedby={fieldErrors.description ? 'err-description' : undefined} />
            {err('description')}
          </div>

          <div>
            <label htmlFor="exp-amount" className={label}>Amount (₹) <span className="text-red-500">*</span></label>
            <input id="exp-amount" type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0.00" className="input" aria-invalid={!!fieldErrors.amount} aria-describedby={fieldErrors.amount ? 'err-amount' : undefined} />
            {err('amount')}
          </div>

          <div>
            <label htmlFor="exp-category" className={label}>Category <span className="text-red-500">*</span></label>
            <select id="exp-category" value={form.category} onChange={(e) => set({ category: e.target.value })} className="input">
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {err('category')}
          </div>

          {budget && (
            <p className={`sm:col-span-2 -mt-2 text-xs ${budget.state === 'reached' || budget.state === 'not_configured' ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`} aria-live="polite">
              {budget.state === 'not_configured'
                ? `No monthly limit is set for ${budget.category}. Ask the superadmin to set one before adding ${budget.category} expenses.`
                : `${budget.category} budget for ${hint.month} (shared by everyone): ${formatINR(budget.remaining)} left of ${formatINR(budget.limit)}${budget.state === 'reached' ? ' (limit reached)' : ''}`}
            </p>
          )}

          <div>
            <label htmlFor="exp-date" className={label}>Date</label>
            <input id="exp-date" type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} className="input" />
            {err('date')}
          </div>

          <div>
            <label htmlFor="exp-paidby" className={label}>Paid by <span className="text-red-500">*</span></label>
            {allowOthers ? (
              <select id="exp-paidby" value={form.paidBy} onChange={(e) => set({ paidBy: e.target.value })} className="input">
                <option value="">Select person</option>
                {users.map((p) => <option key={p._id} value={p._id}>{personName(p)}</option>)}
              </select>
            ) : (
              <input id="exp-paidby" type="text" readOnly value={editing ? personName(expense.paidBy) : `${personName(user)} (you)`} className="input bg-gray-50 dark:bg-slate-700" aria-describedby="paidby-note" />
            )}
            {!allowOthers && <p id="paidby-note" className="mt-1 text-xs text-gray-500 dark:text-gray-400">Expenses are recorded against the person who paid.</p>}
            {err('paidBy')}
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="exp-remarks" className={label}>Remarks</label>
            <textarea id="exp-remarks" rows={2} maxLength={500} value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} placeholder="Additional notes" className="input" />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="exp-receipt" className={label}>Receipt / proof of expense <span className="text-red-500">*</span></label>
            {editing && expense.receipt?.filename && !file && (
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Current file: {expense.receipt.filename}. Choose a new file below to replace it, or leave this empty to keep it.</p>
            )}
            <input id="exp-receipt" type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" onChange={onFile} className="input" aria-describedby="receipt-help" />
            <p id="receipt-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">PDF, JPG or PNG, up to 2 MB. Large photos are resized automatically.</p>
            {file && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{file.name} ({Math.max(1, Math.round(file.size / 1024))} KB). {fileNote}</p>}
            {err('receipt')}
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
          <button type="button" onClick={onClose} disabled={submitting} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={submitting} className="btn btn-primary">{submitting ? 'Saving…' : editing ? 'Update expense' : 'Add expense'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default ExpenseFormModal;

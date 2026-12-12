import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '../common/Card';
import { leaveAPI } from '../../services/api';
import { dayWord, errorMessage, formatWhen } from './leaveUtils';

// Leave policy (superadmin). Everyone else sees the rules in plain words on the apply form instead.
const PolicyPanel = ({ policy, onSaved }) => {
  const [form, setForm] = useState({ regularAllowanceDays: '', regularPendingExpiryHours: '', ceoRecipient: '', bankStartMonth: '', categoryRulesStartMonth: '', sickMonthlyDays: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (policy) setForm({ regularAllowanceDays: String(policy.regularAllowanceDays), regularPendingExpiryHours: String(policy.regularPendingExpiryHours), ceoRecipient: policy.ceoRecipient || '', bankStartMonth: policy.bankStartMonth || '', categoryRulesStartMonth: policy.categoryRulesStartMonth || '', sickMonthlyDays: String(policy.sickMonthlyDays ?? 2) });
  }, [policy]);

  const set = (key) => (e) => { setError(''); setForm((f) => ({ ...f, [key]: e.target.value })); };
  const days = Number(form.regularAllowanceDays);
  const hours = Number(form.regularPendingExpiryHours);
  const sick = Number(form.sickMonthlyDays);
  const valid = Number.isInteger(days) && days >= 0 && days <= 31 && Number.isInteger(sick) && sick >= 0 && sick <= 31 && Number.isInteger(hours) && hours >= 1 && hours <= 720 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.ceoRecipient.trim());

  const save = async (e) => {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    try {
      await leaveAPI.updatePolicy({
        regularAllowanceDays: days,
        regularPendingExpiryHours: hours,
        ceoRecipient: form.ceoRecipient.trim(),
        ...(form.bankStartMonth && form.bankStartMonth !== policy.bankStartMonth ? { bankStartMonth: form.bankStartMonth } : {}),
        ...(sick !== policy.sickMonthlyDays ? { sickMonthlyDays: sick } : {}),
        ...(form.categoryRulesStartMonth && form.categoryRulesStartMonth !== policy.categoryRulesStartMonth ? { categoryRulesStartMonth: form.categoryRulesStartMonth } : {})
      });
      toast.success('Leave policy saved');
      onSaved();
    } catch (err) {
      setError(errorMessage(err, 'Could not save the policy'));
    } finally {
      setSaving(false);
    }
  };

  if (!policy) return null;
  return (
    <Card className="!rounded-md">
      <CardHeader>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Leave policy</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">Only a superadmin can change this. Every change is written to the audit log.{policy.updatedAt ? ` Last changed ${formatWhen(policy.updatedAt)}.` : ' Using the built-in defaults.'}</p>
      </CardHeader>
      <CardBody>
        <form onSubmit={save} className="space-y-4 max-w-xl">
          <div>
            <label htmlFor="policy-allowance" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Leave earned per month (days)</label>
            <input id="policy-allowance" type="number" min="0" max="31" className="input" value={form.regularAllowanceDays} onChange={set('regularAllowanceDays')} aria-describedby="policy-allowance-help" />
            <p id="policy-allowance-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">Added to each person's leave balance every calendar month (India time); unused days carry over and never expire. Pending and approved days both count; rejected, cancelled and expired days are released. Currently {dayWord(policy.regularAllowanceDays)}. A change applies to months not yet credited; past credits stay as they were.</p>
          </div>
          <div>
            <label htmlFor="policy-bank" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Leave balance starts in (month)</label>
            <input id="policy-bank" type="month" className="input" value={form.bankStartMonth} onChange={set('bankStartMonth')} aria-describedby="policy-bank-help" />
            <p id="policy-bank-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {policy.bankStartMonth
                ? `The cumulative leave balance has been on since ${policy.bankStartMonth}. This cannot be changed once leave has been credited.`
                : 'Empty: the old rule applies (a fixed number of days per month, nothing carried over). Choose the current month to switch on the carry-over balance. Nobody is credited for earlier months.'}
            </p>
          </div>
          {policy.bankStartMonth && (
            <>
              <div>
                <label htmlFor="policy-cutover" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Paid sick and unpaid leave rules start in (month)</label>
                <input id="policy-cutover" type="month" className="input" value={form.categoryRulesStartMonth} onChange={set('categoryRulesStartMonth')} aria-describedby="policy-cutover-help" />
                <p id="policy-cutover-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {policy.categoryRulesStartMonth
                    ? `Since ${policy.categoryRulesStartMonth} the only paid leave is paid sick leave, which resets every month with no carry-over. Any other leave is unpaid. The shared balance stops at the end of the month before, and what is left on it lapses. This cannot be changed once paid sick leave has been credited.`
                    : 'Empty: the shared leave balance (with carry-over) still applies. Run the cutover dry run first (GET /api/leaves/bank/reconciliation?cutoverMonth=YYYY-MM) to see which balances would lapse and which older leave would count as unpaid.'}
                </p>
              </div>
              <div>
                <label htmlFor="policy-sick" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Paid sick leave per month (days)</label>
                <input id="policy-sick" type="number" min="0" max="31" className="input" value={form.sickMonthlyDays} onChange={set('sickMonthlyDays')} aria-describedby="policy-sick-help" />
                <p id="policy-sick-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">The company handbook gives 2 days a month. Each month's credit is fixed when it is first needed, so a change applies to months not yet credited.</p>
              </div>
            </>
          )}
          <div>
            <label htmlFor="policy-expiry" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Regular leave: expire undecided requests after (hours)</label>
            <input id="policy-expiry" type="number" min="1" max="720" className="input" value={form.regularPendingExpiryHours} onChange={set('regularPendingExpiryHours')} aria-describedby="policy-expiry-help" />
            <p id="policy-expiry-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">Longer leave does not expire by time. Any request still undecided once its first day has passed expires.</p>
          </div>
          <div>
            <label htmlFor="policy-ceo" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Longer leave: CEO email address</label>
            <input id="policy-ceo" type="email" className="input" value={form.ceoRecipient} onChange={set('ceoRecipient')} aria-describedby="policy-ceo-help" />
            <p id="policy-ceo-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">Notified of every longer leave application and its outcome. The email is a notification only: it never approves anything.</p>
          </div>
          {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary" disabled={!valid || saving}>{saving ? 'Saving…' : 'Save policy'}</button>
        </form>
      </CardBody>
    </Card>
  );
};

export default PolicyPanel;

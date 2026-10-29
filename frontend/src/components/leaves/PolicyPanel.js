import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '../common/Card';
import { leaveAPI } from '../../services/api';
import { dayWord, errorMessage, formatWhen } from './leaveUtils';

// Leave policy (superadmin). Everyone else sees the rules in plain words on the apply form instead.
const PolicyPanel = ({ policy, onSaved }) => {
  const [form, setForm] = useState({ regularAllowanceDays: '', regularPendingExpiryHours: '', ceoRecipient: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (policy) setForm({ regularAllowanceDays: String(policy.regularAllowanceDays), regularPendingExpiryHours: String(policy.regularPendingExpiryHours), ceoRecipient: policy.ceoRecipient || '' });
  }, [policy]);

  const set = (key) => (e) => { setError(''); setForm((f) => ({ ...f, [key]: e.target.value })); };
  const days = Number(form.regularAllowanceDays);
  const hours = Number(form.regularPendingExpiryHours);
  const valid = Number.isInteger(days) && days >= 0 && days <= 31 && Number.isInteger(hours) && hours >= 1 && hours <= 720 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.ceoRecipient.trim());

  const save = async (e) => {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    try {
      await leaveAPI.updatePolicy({ regularAllowanceDays: days, regularPendingExpiryHours: hours, ceoRecipient: form.ceoRecipient.trim() });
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
    <Card>
      <CardHeader>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Leave policy</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">Only a superadmin can change this. Every change is written to the audit log.{policy.updatedAt ? ` Last changed ${formatWhen(policy.updatedAt)}.` : ' Using the built-in defaults.'}</p>
      </CardHeader>
      <CardBody>
        <form onSubmit={save} className="space-y-4 max-w-xl">
          <div>
            <label htmlFor="policy-allowance" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Regular leave: paid days per month</label>
            <input id="policy-allowance" type="number" min="0" max="31" className="input" value={form.regularAllowanceDays} onChange={set('regularAllowanceDays')} aria-describedby="policy-allowance-help" />
            <p id="policy-allowance-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">Counted per calendar month (India time). Pending and approved days both count; rejected, cancelled and expired days are released. Currently {dayWord(policy.regularAllowanceDays)}.</p>
          </div>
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

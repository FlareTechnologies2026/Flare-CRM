import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { goalAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';

const dateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const toIso = (s) => `${s}T00:00:00+05:30`;

// Create or edit a goal (kpis.manage). `goal` is the goal being edited, or null for a new one.
const GoalFormModal = ({ isOpen, goal, onClose, onSaved }) => {
  const { jobRoles } = useJobRoles() || {};
  const [options, setOptions] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setForm({
      title: goal?.title || '', description: goal?.description || '', level: goal?.level || 'company', jobRole: goal?.jobRole || '',
      parent: goal?.parent || '', owner: goal?.owner?._id || '', startDate: dateInput(goal?.startDate), endDate: dateInput(goal?.endDate), kpis: goal?.kpis || []
    });
    goalAPI.options().then((res) => setOptions(res.data.data)).catch(() => setError('Could not load the form options.'));
  }, [isOpen, goal]);

  if (!form) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const toggleKpi = (id) => setForm({ ...form, kpis: form.kpis.includes(id) ? form.kpis.filter((k) => k !== id) : [...form.kpis, id] });

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.owner || !form.startDate || !form.endDate) { setError('Title, owner, start and end date are required.'); return; }
    setSaving(true);
    setError('');
    const body = {
      title: form.title.trim(), description: form.description.trim(), level: form.level, jobRole: form.level === 'team' ? form.jobRole || null : null,
      parent: form.parent || null, owner: form.owner, startDate: toIso(form.startDate), endDate: toIso(form.endDate), kpis: form.kpis
    };
    try {
      const res = goal ? await goalAPI.update(goal.id, body) : await goalAPI.create(body);
      toast.success(goal ? 'Goal saved' : 'Goal created');
      onSaved(res.data.data);
    } catch (err) {
      setError(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not save the goal.');
    } finally { setSaving(false); }
  };

  const parents = (options?.goals || []).filter((g) => !goal || g._id !== goal.id);
  return (
    <Modal isOpen={isOpen} onClose={saving ? () => {} : onClose} title={goal ? 'Edit goal' : 'New goal'} size="lg">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div><label htmlFor="g-title" className="label">Title</label><input id="g-title" className="input" maxLength={120} value={form.title} onChange={set('title')} placeholder="e.g. Grow retainer revenue 20% this year" autoFocus /></div>
        <div><label htmlFor="g-desc" className="label">Why it matters <span className="font-normal text-gray-400">(optional)</span></label><textarea id="g-desc" className="input" rows={2} maxLength={1000} value={form.description} onChange={set('description')} /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label htmlFor="g-level" className="label">Level</label>
            <select id="g-level" className="input" value={form.level} onChange={set('level')}><option value="company">Company goal</option><option value="team">Team goal</option></select>
          </div>
          {form.level === 'team' && (
            <div><label htmlFor="g-role" className="label">Team (job role)</label>
              <select id="g-role" className="input" value={form.jobRole} onChange={set('jobRole')}><option value="">Any team</option>{(jobRoles || []).map((r) => <option key={r.key} value={r.key}>{r.name || r.label}</option>)}</select>
            </div>
          )}
          <div><label htmlFor="g-owner" className="label">Owner</label>
            <select id="g-owner" className="input" value={form.owner} onChange={set('owner')}><option value="">Choose…</option>{(options?.people || []).map((p) => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}</select>
          </div>
          <div><label htmlFor="g-parent" className="label">Contributes to <span className="font-normal text-gray-400">(optional)</span></label>
            <select id="g-parent" className="input" value={form.parent} onChange={set('parent')}><option value="">No parent goal</option>{parents.map((g) => <option key={g._id} value={g._id}>{g.title}</option>)}</select>
          </div>
          <div><label htmlFor="g-start" className="label">Start</label><input id="g-start" type="date" className="input" value={form.startDate} onChange={set('startDate')} /></div>
          <div><label htmlFor="g-end" className="label">End</label><input id="g-end" type="date" className="input" value={form.endDate} onChange={set('endDate')} /></div>
        </div>
        <fieldset>
          <legend className="label">Linked KPIs <span className="font-normal text-gray-400">(progress rolls up from their current results)</span></legend>
          <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-gray-200 p-2 dark:border-gray-700">
            {(options?.kpis || []).length === 0 && <p className="text-sm text-gray-500">No KPIs in the library yet.</p>}
            {(options?.kpis || []).map((k) => (
              <label key={k._id} className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
                <input type="checkbox" checked={form.kpis.includes(k._id)} onChange={() => toggleKpi(k._id)} /> {k.name} <span className="text-xs text-gray-400">{k.frequency}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !options}>{saving ? 'Saving…' : goal ? 'Save' : 'Create goal'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default GoalFormModal;

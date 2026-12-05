import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { clientKpiAPI } from '../../services/api';
import { UNIT_LABEL } from '../kpis/kpiStatus';

// Add a KPI for a client, or edit one (name, description, target, tolerance: how it is measured is fixed once created).
const ClientKpiModal = ({ isOpen, clientId, kpi, onClose, onSaved }) => {
  const [metrics, setMetrics] = useState([]);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setForm(kpi
      ? { name: kpi.name, description: kpi.description, target: kpi.target ?? '', tolerancePct: kpi.tolerancePct }
      : { name: '', description: '', source: 'auto', metricKey: 'on_time_rate', unit: 'number', direction: 'higher_is_better', accumulates: false, frequency: 'monthly', target: '', tolerancePct: 10 });
    clientKpiAPI.meta().then((res) => setMetrics(res.data.data.metrics)).catch(() => {});
  }, [isOpen, kpi]);
  if (!form) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    const target = form.target === '' ? null : Number(form.target);
    if (target !== null && !Number.isFinite(target)) { setError('The target must be a number.'); return; }
    const metric = metrics.find((m) => m.key === form.metricKey);
    const body = kpi
      ? { name: form.name.trim(), description: form.description.trim(), target, tolerancePct: Number(form.tolerancePct) }
      : {
        client: clientId, name: form.name.trim() || (metric ? metric.label : ''), description: form.description.trim(), source: form.source, frequency: form.frequency, target, tolerancePct: Number(form.tolerancePct),
        ...(form.source === 'auto' ? { metricKey: form.metricKey } : { unit: form.unit, direction: form.direction, accumulates: Boolean(form.accumulates) })
      };
    setSaving(true);
    setError('');
    try {
      const res = kpi ? await clientKpiAPI.update(kpi.id, body) : await clientKpiAPI.create(body);
      toast.success(kpi ? 'KPI saved' : 'KPI added');
      onSaved(res.data.data);
    } catch (err) {
      setError(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not save the KPI.');
    } finally { setSaving(false); }
  };

  const metric = metrics.find((m) => m.key === form.metricKey);
  return (
    <Modal isOpen={isOpen} onClose={saving ? () => {} : onClose} title={kpi ? `Edit · ${kpi.name}` : 'Add a client KPI'} size="md">
      <form onSubmit={submit} className="space-y-4" noValidate>
        {!kpi && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label htmlFor="ck-source" className="label">Measured</label>
              <select id="ck-source" className="input" value={form.source} onChange={set('source')}><option value="auto">Automatically from the client's boards</option><option value="manual">Entered manually</option></select>
            </div>
            <div><label htmlFor="ck-freq" className="label">Period</label>
              <select id="ck-freq" className="input" value={form.frequency} onChange={set('frequency')}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select>
            </div>
            {form.source === 'auto' ? (
              <div className="sm:col-span-2"><label htmlFor="ck-metric" className="label">What to measure</label>
                <select id="ck-metric" className="input" value={form.metricKey} onChange={set('metricKey')}>{metrics.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select>
                {metric && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{metric.description}</p>}
              </div>
            ) : (
              <>
                <div><label htmlFor="ck-unit" className="label">Unit</label>
                  <select id="ck-unit" className="input" value={form.unit} onChange={set('unit')}>{Object.entries(UNIT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                </div>
                <div><label htmlFor="ck-dir" className="label">Better when</label>
                  <select id="ck-dir" className="input" value={form.direction} onChange={set('direction')}><option value="higher_is_better">Higher</option><option value="lower_is_better">Lower</option></select>
                </div>
                <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.accumulates} onChange={set('accumulates')} /> Builds up over the period (judged against the pace to date)</label>
              </>
            )}
          </div>
        )}
        <div><label htmlFor="ck-name" className="label">Name</label><input id="ck-name" className="input" maxLength={80} value={form.name} onChange={set('name')} placeholder={!kpi && form.source === 'auto' && metric ? metric.label : 'e.g. Client satisfaction score'} /></div>
        <div><label htmlFor="ck-desc" className="label">What was agreed <span className="font-normal text-gray-400">(optional)</span></label><input id="ck-desc" className="input" maxLength={300} value={form.description} onChange={set('description')} /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label htmlFor="ck-target" className="label">Target</label><input id="ck-target" type="number" step="any" className="input" value={form.target} onChange={set('target')} placeholder="No target = tracking only" /></div>
          <div><label htmlFor="ck-tol" className="label">Tolerance (%)</label><input id="ck-tol" type="number" min={0} max={50} className="input" value={form.tolerancePct} onChange={set('tolerancePct')} /></div>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : kpi ? 'Save' : 'Add KPI'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default ClientKpiModal;

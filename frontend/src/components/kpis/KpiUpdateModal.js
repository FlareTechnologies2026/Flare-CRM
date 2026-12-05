import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { kpiAPI } from '../../services/api';
import { UNIT_ADORNMENT, statusMeta } from './kpiStatus';
import { formatKpiValue } from './KpiValue';

// Enter a value for a manual KPI. `row` is the result the person clicked Update on. The period select lists only the
// periods the server says this user may still update (the current one, plus the one that just ended while the 7-day
// window is open, or any period for a manager). Errors from the server show inline and the form keeps its values.
const KpiUpdateModal = ({ isOpen, onClose, row, periods: given, onSaved }) => {
  const [options, setOptions] = useState(given || null);
  const [periodId, setPeriodId] = useState(row ? row.id : '');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const unit = row?.definition.unit;

  useEffect(() => {
    if (!isOpen || !row || given) return undefined;
    let cancelled = false;
    kpiAPI.getAssignment(row.assignmentId, { history: 3 })
      .then((res) => { if (!cancelled) setOptions(res.data.data.history); })
      .catch(() => { if (!cancelled) setOptions([row]); });
    return () => { cancelled = true; };
  }, [isOpen, row, given]);

  useEffect(() => { if (isOpen && row) { setPeriodId(row.id); setValue(''); setNote(''); setError(''); } }, [isOpen, row]);

  if (!row) return null;
  const choices = (options || [row]).filter((r) => r.canEdit || r.id === row.id);
  const picked = choices.find((r) => r.id === periodId) || row;

  const submit = async (e) => {
    e.preventDefault();
    const n = Number(value);
    if (value === '' || !Number.isFinite(n)) { setError('Enter a number.'); return; }
    if (unit === 'count' && (!Number.isInteger(n) || n < 0)) { setError('Enter a whole number, zero or more.'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await kpiAPI.addEntry(row.assignmentId, { value: n, note: note.trim() || undefined, periodStart: picked.period.start });
      const saved = res.data.data;
      const pts = saved.points === null || saved.points === undefined ? '' : ` · ${saved.points} pts${saved.state === 'closed' ? '' : ' (provisional)'}`;
      toast.success(`Saved · ${statusMeta(saved.status).label}${pts}`);
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not save. Try again.');
    } finally { setSaving(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={saving ? () => {} : onClose} title={`Update · ${row.definition.name}`} size="sm">
      <form onSubmit={submit} noValidate className="space-y-4">
        {choices.length > 1 && (
          <div>
            <label htmlFor="kpi-period" className="label">Period</label>
            <select id="kpi-period" className="input" value={picked.id} onChange={(e) => setPeriodId(e.target.value)}>
              {choices.map((r) => <option key={r.id} value={r.id}>{r.period.label}{r.state === 'closed' ? ' (ended)' : ''}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="kpi-value" className="label">Value</label>
          <div className="relative">
            {UNIT_ADORNMENT[unit] && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">{UNIT_ADORNMENT[unit]}</span>}
            <input id="kpi-value" type="number" inputMode="decimal" step={unit === 'count' ? 1 : 'any'} min={unit === 'count' ? 0 : undefined}
              className={`input ${UNIT_ADORNMENT[unit] ? 'pl-8' : ''}`} value={value} onChange={(e) => setValue(e.target.value)} autoFocus aria-invalid={Boolean(error)} />
          </div>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {picked.target != null ? `Target ${formatKpiValue(picked.target, unit)}. ` : ''}
            {picked.actual != null ? `Last value ${formatKpiValue(picked.actual, unit)}.` : 'Nothing entered yet.'}
          </p>
        </div>
        <div>
          <label htmlFor="kpi-note" className="label">Note <span className="font-normal text-gray-400">(optional)</span></label>
          <textarea id="kpi-note" className="input" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="mt-0.5 text-right text-xs text-gray-400">{note.length}/300</p>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
};

export default KpiUpdateModal;

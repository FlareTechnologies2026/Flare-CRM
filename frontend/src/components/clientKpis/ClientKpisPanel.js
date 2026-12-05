import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardHeader, CardBody } from '../common/Card';
import Modal from '../common/Modal';
import { clientKpiAPI } from '../../services/api';
import KpiStatusPill from '../kpis/KpiStatusPill';
import KpiBulletBar from '../kpis/KpiBulletBar';
import { formatKpiValue } from '../kpis/KpiValue';
import { FREQUENCY_LABEL, UNIT_ADORNMENT } from '../kpis/kpiStatus';
import ClientKpiModal from './ClientKpiModal';

// The KPIs agreed for one client, on the client page: this period's value against target, last period's outcome, and
// (for the account manager / clients.edit) entering manual values, adding, editing and archiving KPIs.
const targetText = (k) => (k.target === null ? 'No target' : `${k.direction === 'lower_is_better' ? '≤ ' : ''}${formatKpiValue(k.target, k.unit)}`);

const EntryModal = ({ kpi, onClose, onSaved }) => {
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const n = Number(value);
    if (value === '' || !Number.isFinite(n)) { setError('Enter a number.'); return; }
    setSaving(true);
    try {
      await clientKpiAPI.addEntry(kpi.id, { value: n, note: note.trim() || undefined });
      toast.success('Saved');
      onSaved();
    } catch (err) { setError(err.response?.data?.errors?.[0]?.message || err.response?.data?.message || 'Could not save.'); } finally { setSaving(false); }
  };
  return (
    <Modal isOpen onClose={saving ? () => {} : onClose} title={`Update · ${kpi.name}`} size="sm">
      <form onSubmit={submit} className="space-y-3" noValidate>
        <div><label htmlFor="cke-value" className="label">Value for {kpi.current?.period.label}</label>
          <div className="relative">
            {UNIT_ADORNMENT[kpi.unit] && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">{UNIT_ADORNMENT[kpi.unit]}</span>}
            <input id="cke-value" type="number" step="any" className={`input ${UNIT_ADORNMENT[kpi.unit] ? 'pl-8' : ''}`} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
          </div>
          <p className="mt-1 text-xs text-gray-500">Target {targetText(kpi)}. {kpi.current?.actual !== null && kpi.current?.actual !== undefined ? `Last value ${formatKpiValue(kpi.current.actual, kpi.unit)}.` : 'Nothing entered yet.'}</p>
        </div>
        <div><label htmlFor="cke-note" className="label">Note <span className="font-normal text-gray-400">(optional)</span></label><textarea id="cke-note" className="input" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className="btn btn-primary" disabled={saving}>Save</button></div>
      </form>
    </Modal>
  );
};

const ClientKpisPanel = ({ clientId }) => {
  const [data, setData] = useState(null);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | kpi
  const [entering, setEntering] = useState(null);

  const load = useCallback(() => {
    clientKpiAPI.list({ client: clientId, archived }).then((res) => { setData(res.data.data); setError(''); })
      .catch((err) => setError(err.response?.status === 403 ? '' : err.response?.data?.message || 'Could not load client KPIs.'));
  }, [clientId, archived]);
  useEffect(load, [load]);

  const toggleArchive = async (k) => {
    try { await (k.isArchived ? clientKpiAPI.unarchive(k.id) : clientKpiAPI.archive(k.id)); toast.success(k.isArchived ? 'Restored' : 'Archived'); load(); } catch (err) { toast.error(err.response?.data?.message || 'Could not change it.'); }
  };

  if (!data && !error) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">KPIs</h3>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-gray-500"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archived</label>
            {data?.canManage && !archived && <button type="button" className="btn btn-primary !py-1.5 text-sm" onClick={() => setEditing('new')}>Add KPI</button>}
          </div>
        </div>
      </CardHeader>
      <CardBody>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {data && data.kpis.length === 0 && <p className="py-4 text-center text-gray-500">{archived ? 'No archived KPIs.' : 'No KPIs agreed for this client yet.'}</p>}
        {data && data.kpis.length > 0 && (
          <ul className="space-y-3">
            {data.kpis.map((k) => (
              <li key={k.id} className="rounded-lg bg-gray-50 p-4 dark:bg-gray-700">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-4">
                  <div className="min-w-0 md:flex-1">
                    <p className="font-medium text-gray-900 dark:text-white">{k.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{k.source === 'auto' ? `Automatic · ${k.metricLabel}` : 'Manual'} · {FREQUENCY_LABEL[k.frequency]}{k.description ? ` · ${k.description}` : ''}</p>
                  </div>
                  {k.current && (
                    <div className="md:w-56">
                      <p className="mb-1 text-sm"><span className="font-semibold text-gray-900 dark:text-white">{formatKpiValue(k.current.actual, k.unit)}</span> <span className="text-gray-500">/ {targetText(k)}</span></p>
                      <KpiBulletBar actual={k.current.actual} target={k.current.target} expected={k.current.expected} unit={k.unit} direction={k.direction} />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 md:w-60 md:justify-end">
                    {k.current && <KpiStatusPill status={k.current.status} />}
                    {data.canEnter && k.source === 'manual' && !k.isArchived && <button type="button" className="btn btn-secondary !px-3 !py-1 text-sm" onClick={() => setEntering(k)}>Update</button>}
                    {data.canManage && !k.isArchived && <button type="button" className="text-sm text-primary-700 hover:underline dark:text-primary-300" onClick={() => setEditing(k)}>Edit</button>}
                    {data.canManage && <button type="button" className="text-sm text-gray-500 hover:underline" onClick={() => toggleArchive(k)}>{k.isArchived ? 'Restore' : 'Archive'}</button>}
                  </div>
                </div>
                {k.current && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{k.current.period.label}: {k.current.explanation}</p>}
                {k.previous && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{k.previous.period.label}: {formatKpiValue(k.previous.actual, k.unit)} · <KpiStatusPill status={k.previous.status} /></p>}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      {editing && <ClientKpiModal isOpen clientId={clientId} kpi={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {entering && <EntryModal kpi={entering} onClose={() => setEntering(null)} onSaved={() => { setEntering(null); load(); }} />}
    </Card>
  );
};

export default ClientKpisPanel;

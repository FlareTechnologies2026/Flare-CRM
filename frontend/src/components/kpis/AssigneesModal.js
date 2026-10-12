import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import EmployeePicker from '../common/EmployeePicker';
import KpiStatusPill from './KpiStatusPill';
import { formatKpiValue } from './KpiValue';
import { kpiAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';
import { UNIT_ADORNMENT } from './kpiStatus';

const msg = (err, fallback) => err.response?.data?.errors?.[0]?.message || err.response?.data?.message || fallback;

// Who owns this KPI, with each person's own target (edited inline, saved on blur or Enter) and their current status.
// Role KPIs follow people's job roles automatically; "Add person" is for individually assigned KPIs.
const AssigneesModal = ({ isOpen, onClose, definition, onChanged }) => {
  const { jobRoleLabel } = useJobRoles();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [drafts, setDrafts] = useState({});
  const [ending, setEnding] = useState(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await kpiAPI.getDefinitionAssignments(definition._id);
      if (!mounted.current) return;
      setRows(res.data.data.assignments);
      setDrafts({});
      setError('');
    } catch (err) {
      if (mounted.current) setError(msg(err, 'Could not load the assignees.'));
    }
  }, [definition._id]);

  useEffect(() => {
    mounted.current = true;
    if (isOpen) load();
    return () => { mounted.current = false; };
  }, [isOpen, load]);

  const saveTarget = async (row) => {
    const draft = drafts[row.id];
    if (draft === undefined) return;
    const current = row.target === null ? '' : String(row.target);
    if (draft === current) { setDrafts((d) => { const n = { ...d }; delete n[row.id]; return n; }); return; }
    const n = draft === '' ? null : Number(draft);
    if (n !== null && !Number.isFinite(n)) { toast.error('The target must be a number.'); setDrafts((d) => { const x = { ...d }; delete x[row.id]; return x; }); return; }
    try {
      await kpiAPI.updateAssignment(row.id, { target: n });
      toast.success('Target saved');
      onChanged();
      await load();
    } catch (err) {
      toast.error(msg(err, 'Could not save the target.'));
      setDrafts((d) => { const x = { ...d }; delete x[row.id]; return x; }); // revert the field to what is stored
    }
  };

  const endIt = async (row) => {
    setBusy(true);
    try {
      await kpiAPI.endAssignment(row.id);
      toast.success('Assignment ended');
      setEnding(null);
      onChanged();
      await load();
    } catch (err) { toast.error(msg(err, 'Could not end the assignment.')); } finally { setBusy(false); }
  };

  const addPerson = async (picked) => {
    const user = picked[picked.length - 1];
    if (!user) return;
    try {
      await kpiAPI.addAssignment(definition._id, { owner: user._id });
      toast.success(`Assigned to ${user.firstName} ${user.lastName}`);
      onChanged();
      await load();
    } catch (err) { toast.error(msg(err, 'Could not assign that person.')); }
  };

  const adorn = UNIT_ADORNMENT[definition.unit];

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Assignees · ${definition.name}`} size="lg">
      <div className="space-y-4">
        {definition.jobRole
          ? <p className="text-sm text-gray-600 dark:text-gray-300">Everyone with the job role <strong>{jobRoleLabel(definition.jobRole)}</strong> owns this KPI automatically. You can give each person their own target.</p>
          : <p className="text-sm text-gray-600 dark:text-gray-300">This KPI is assigned to specific people.</p>}

        {error && <p role="alert" className="text-sm text-red-600">{error} <button type="button" className="underline" onClick={load}>Retry</button></p>}
        {!rows && !error && <div className="space-y-2" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-700" />)}</div>}
        {rows && rows.length === 0 && <p className="py-4 text-center text-sm text-gray-500">Nobody owns this KPI yet.</p>}

        {rows && rows.length > 0 && (
          <div className="max-h-[50vh] overflow-auto rounded-xl border border-gray-200 dark:border-gray-700">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs uppercase tracking-wider text-gray-500 dark:bg-gray-700/50 dark:text-gray-400">
                <tr><th className="px-3 py-2">Person</th><th className="px-3 py-2">Target</th><th className="px-3 py-2">This period</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2">
                      <p className="font-medium text-gray-900 dark:text-white">{row.owner.firstName} {row.owner.lastName}</p>
                      <p className="text-xs text-gray-500">{jobRoleLabel(row.owner.jobRole) || 'No job role'}{row.origin === 'individual' ? ' · individual' : ''}</p>
                    </td>
                    <td className="px-3 py-2">
                      <div className="relative w-28">
                        {adorn && <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-500">{adorn}</span>}
                        <input type="number" step="any" aria-label={`Target for ${row.owner.firstName} ${row.owner.lastName}`} placeholder="None"
                          className={`input !py-1.5 text-sm ${adorn ? 'pl-6' : ''}`}
                          value={drafts[row.id] !== undefined ? drafts[row.id] : (row.target === null ? '' : String(row.target))}
                          onChange={(e) => setDrafts((d) => ({ ...d, [row.id]: e.target.value }))}
                          onBlur={() => saveTarget(row)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {row.status ? <div className="flex flex-wrap items-center gap-2"><KpiStatusPill status={row.status} /><span className="text-xs text-gray-500">{formatKpiValue(row.actual, definition.unit)}</span></div> : <span className="text-gray-400">—</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {ending === row.id ? (
                        <span className="inline-flex items-center gap-2">
                          <button type="button" className="text-xs text-gray-500 hover:underline" onClick={() => setEnding(null)} disabled={busy}>Keep</button>
                          <button type="button" className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700" onClick={() => endIt(row)} disabled={busy}>{busy ? 'Ending…' : 'Confirm end'}</button>
                        </span>
                      ) : (
                        <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => setEnding(row.id)}>End</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && rows.length > 0 && <p className="text-xs text-gray-500 dark:text-gray-400">A new target applies to the current period and later ones. Finished periods keep the target they had. Ending an assignment keeps the person's history.</p>}

        {!definition.jobRole && <EmployeePicker value={[]} onChange={addPerson} label="Add person" />}

        <div className="flex justify-end border-t border-gray-200 pt-3 dark:border-gray-700">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Done</button>
        </div>
      </div>
    </Modal>
  );
};

export default AssigneesModal;

import React, { useEffect, useState } from 'react';
import { BriefcaseIcon, PencilSquareIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { jobRoleAPI } from '../../services/api';
import { useJobRoles } from '../../context/JobRolesContext';

const NAME_MAX = 40;
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';
const apiMessage = (err, fallback) => err.response?.data?.message || fallback;

// Manage JOB roles: what people do (Project Manager, Graphic Designer, ...). This is separate from the access-level roles
// managed by "Manage Roles": a job role carries no permissions and never changes anyone's access. Renaming changes only
// the display name. Removing one that is in use asks whether to move people and KPIs to another job role or clear it.
// props: onChanged() (reload people / KPI lists after a change)
const ManageJobRolesModal = ({ isOpen, onClose, onChanged }) => {
  const { jobRoles, reload } = useJobRoles();
  const [view, setView] = useState({ name: 'list' }); // list | form (role = null to add) | remove (role)
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [choice, setChoice] = useState('');           // '' | '__clear__' | a job role key
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (isOpen) reload(); else { setView({ name: 'list' }); setError(''); } }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const openForm = (role = null) => { setName(role ? role.name : ''); setError(''); setView({ name: 'form', role }); };
  const openRemove = (role) => { setChoice(''); setError(''); setView({ name: 'remove', role }); };
  const back = () => { setView({ name: 'list' }); setError(''); };

  const save = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    const editing = view.role;
    if (!trimmed) { setError('Job role name is required.'); return; }
    if (trimmed.length > NAME_MAX) { setError(`Job role name can be at most ${NAME_MAX} characters.`); return; }
    if (jobRoles.some((r) => r.key !== (editing && editing.key) && r.name.trim().toLowerCase() === trimmed.toLowerCase())) { setError('A job role with this name already exists.'); return; }
    setBusy(true);
    setError('');
    try {
      if (editing) await jobRoleAPI.rename(editing.key, { name: trimmed });
      else await jobRoleAPI.create({ name: trimmed });
      toast.success(editing ? 'Job role renamed' : 'Job role created');
      await reload();
      if (onChanged) await onChanged();
      back();
    } catch (err) {
      setError(apiMessage(err, 'Could not save the job role.')); // what was typed stays in the field
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const role = view.role;
    setBusy(true);
    setError('');
    try {
      const inUse = role.userCount + role.kpiCount > 0;
      const body = !inUse ? {} : choice === '__clear__' ? { clear: true } : { reassignTo: choice };
      const res = await jobRoleAPI.remove(role.key, body);
      toast.success(inUse ? `Job role removed; ${res.data.data.users} ${res.data.data.users === 1 ? 'person' : 'people'} and ${res.data.data.kpis} KPI${res.data.data.kpis === 1 ? '' : 's'} updated` : 'Job role removed');
      await reload();
      if (onChanged) await onChanged();
      back();
    } catch (err) {
      setError(apiMessage(err, 'Could not remove the job role.'));
    } finally {
      setBusy(false);
    }
  };

  const title = view.name === 'form' ? (view.role ? `Rename job role: ${view.role.name}` : 'Add job role') : view.name === 'remove' ? 'Remove job role' : 'Manage job roles';
  const errorBox = error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">{error}</p> : null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="lg">
      {view.name === 'list' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-500 dark:text-slate-400">Job roles describe what people do and decide which KPIs they own. They are separate from access levels (Manage Roles) and never change what anyone can access.</p>
            <button type="button" onClick={() => openForm()} className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              <PlusIcon className="h-4 w-4" aria-hidden="true" /> Add job role
            </button>
          </div>
          {jobRoles.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-600">No job roles yet. Add the first one.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
              {jobRoles.map((r) => (
                <li key={r.key} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="hidden h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-700 sm:flex">
                    <BriefcaseIcon className="h-4 w-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">{r.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{r.userCount} {r.userCount === 1 ? 'person' : 'people'} · {r.kpiCount} KPI{r.kpiCount === 1 ? '' : 's'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => openForm(r)} aria-label={`Rename ${r.name}`} className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">
                      <PencilSquareIcon className="h-4 w-4" aria-hidden="true" /> Rename
                    </button>
                    <button type="button" onClick={() => openRemove(r)} aria-label={`Remove ${r.name}`} className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20">
                      <TrashIcon className="h-4 w-4" aria-hidden="true" /> Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {view.name === 'form' && (
        <form onSubmit={save} className="space-y-4" noValidate>
          <div>
            <label className={label} htmlFor="job-role-name">Job role name *</label>
            <input id="job-role-name" type="text" value={name} maxLength={NAME_MAX} aria-invalid={Boolean(error)} onChange={(e) => setName(e.target.value)} className="input" placeholder="e.g. HR Executive" autoFocus />
            <p className="mt-1 text-xs text-slate-400">{name.length}/{NAME_MAX}</p>
            {view.role && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Renaming only changes how it is displayed. People and KPIs keep this job role.</p>}
          </div>
          {errorBox}
          <div className="flex justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-700">
            <button type="button" onClick={back} className="rounded-xl bg-slate-100 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">{busy ? 'Saving…' : view.role ? 'Save' : 'Add job role'}</button>
          </div>
        </form>
      )}

      {view.name === 'remove' && (() => {
        const role = view.role;
        const inUse = role.userCount + role.kpiCount > 0;
        const targets = jobRoles.filter((r) => r.key !== role.key);
        const parts = [];
        if (role.userCount) parts.push(`${role.userCount} ${role.userCount === 1 ? 'person' : 'people'}`);
        if (role.kpiCount) parts.push(`${role.kpiCount} KPI${role.kpiCount === 1 ? '' : 's'}`);
        return (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 dark:text-slate-300">You are about to remove the job role <strong>{role.name}</strong>. This cannot be undone.</p>
            {inUse ? (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-900/20">
                <p className="text-sm text-amber-800 dark:text-amber-200">{parts.join(' and ')} {role.userCount + role.kpiCount === 1 ? 'uses' : 'use'} this job role. Choose what happens to them. Nobody is deleted and nobody's access changes. People's KPIs follow their new job role.</p>
                <label className={label} htmlFor="job-role-choice">Move them to</label>
                <select id="job-role-choice" value={choice} onChange={(e) => setChoice(e.target.value)} className="input">
                  <option value="">Choose…</option>
                  {targets.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                  <option value="__clear__">No job role (clear it)</option>
                </select>
              </div>
            ) : <p className="text-sm text-slate-500 dark:text-slate-400">Nobody and no KPI uses this job role.</p>}
            {errorBox}
            <div className="flex justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-700">
              <button type="button" onClick={back} className="rounded-xl bg-slate-100 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300">Cancel</button>
              <button type="button" onClick={remove} disabled={busy || (inUse && !choice)} className="rounded-xl bg-red-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
                {busy ? 'Removing…' : `Remove “${role.name}”`}
              </button>
            </div>
          </div>
        );
      })()}
    </Modal>
  );
};

export default ManageJobRolesModal;

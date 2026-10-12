import React, { useEffect, useState } from 'react';
import { LockClosedIcon, PencilSquareIcon, PlusIcon, ShieldCheckIcon, TrashIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { roleAPI } from '../../services/api';
import { AVAILABLE_PERMISSIONS } from '../../utils/permissionGroups';
import { roleStyle } from '../../utils/roleStyles';

const NAME_MAX = 40;
const DESCRIPTION_MAX = 200;
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';
const apiMessage = (err, fallback) => err.response?.data?.message || fallback;

// Manage the role definitions (the "Access Levels" people are assigned in User Management): create, edit and remove.
// Role changes are made by a Super Admin (the server enforces it). Built-in roles can be edited but not removed, and
// Super Admin is shown read-only. Removing a role that people hold asks where to move them first.
// props: roles (from the server), onChanged() (reload roles and users after any change)
const ManageRolesModal = ({ isOpen, onClose, roles, onChanged }) => {
  const [view, setView] = useState({ name: 'list' }); // list | form (role = null for create) | remove (role)
  const [form, setForm] = useState({ name: '', description: '', permissions: [], applyToUsers: false });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [reassignTo, setReassignTo] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!isOpen) { setView({ name: 'list' }); setErrors({}); setFormError(''); } }, [isOpen]);

  const openForm = (role = null) => {
    setForm(role
      ? { name: role.name, description: role.description || '', permissions: [...role.permissions], applyToUsers: false }
      : { name: '', description: '', permissions: [], applyToUsers: false });
    setErrors({});
    setFormError('');
    setView({ name: 'form', role });
  };
  const openRemove = (role) => { setReassignTo(''); setFormError(''); setView({ name: 'remove', role }); };
  const backToList = () => { setView({ name: 'list' }); setErrors({}); setFormError(''); };

  // ---- permissions (hidden groups such as billing keep whatever the role already has) ----------------------------------
  const toggle = (perm) => setForm((f) => ({ ...f, permissions: f.permissions.includes(perm) ? f.permissions.filter((p) => p !== perm) : [...f.permissions, perm] }));
  const toggleGroup = (perms) => setForm((f) => {
    const all = perms.every((p) => f.permissions.includes(p));
    return { ...f, permissions: all ? f.permissions.filter((p) => !perms.includes(p)) : [...new Set([...f.permissions, ...perms])] };
  });

  // ---- save ----------------------------------------------------------------------------------------------------------------
  const validate = (editing) => {
    const next = {};
    const name = form.name.trim();
    if (!name) next.name = 'Role name is required.';
    else if (name.length > NAME_MAX) next.name = `Role name can be at most ${NAME_MAX} characters.`;
    else if (roles.some((r) => r.key !== (editing && editing.key) && r.name.trim().toLowerCase() === name.toLowerCase())) next.name = 'A role with this name already exists.';
    if (form.description.length > DESCRIPTION_MAX) next.description = `Description can be at most ${DESCRIPTION_MAX} characters.`;
    return next;
  };

  const save = async (e) => {
    e.preventDefault();
    const editing = view.role;
    const found = validate(editing);
    setErrors(found);
    setFormError('');
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const body = { name: form.name.trim(), description: form.description.trim(), permissions: form.permissions };
      if (editing) {
        const res = await roleAPI.update(editing.key, { ...body, applyToUsers: form.applyToUsers });
        toast.success(res.data.data.updatedUsers ? `Role updated and applied to ${res.data.data.updatedUsers} user(s)` : 'Role updated');
      } else {
        await roleAPI.create(body);
        toast.success('Role created');
      }
      await onChanged();
      backToList();
    } catch (err) {
      setFormError(apiMessage(err, 'Could not save the role. Please try again.')); // the form keeps what was typed
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const role = view.role;
    setBusy(true);
    setFormError('');
    try {
      const res = await roleAPI.remove(role.key, role.userCount > 0 ? { reassignTo } : {});
      toast.success(res.data.data.reassigned ? `Role removed; ${res.data.data.reassigned} user(s) moved` : 'Role removed');
      await onChanged();
      backToList();
    } catch (err) {
      setFormError(apiMessage(err, 'Could not remove the role.'));
    } finally {
      setBusy(false);
    }
  };

  // ---- views ---------------------------------------------------------------------------------------------------------------
  const title = view.name === 'form' ? (view.role ? `Edit role: ${view.role.name}` : 'Create role') : view.name === 'remove' ? 'Remove role' : 'Manage roles';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="xl">
      {view.name === 'list' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-500 dark:text-slate-400">Roles are the access levels you assign to people. Each role starts people off with its permissions.</p>
            <button type="button" onClick={() => openForm()} className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              <PlusIcon className="h-4 w-4" aria-hidden="true" /> Create role
            </button>
          </div>
          {roles.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-600">No roles to show.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
              {roles.map((r) => (
                <li key={r.key} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className={`hidden h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br sm:flex ${roleStyle(r.key).color}`}>
                    {r.locked ? <LockClosedIcon className="h-4 w-4 text-white" aria-hidden="true" /> : <ShieldCheckIcon className="h-4 w-4 text-white" aria-hidden="true" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                      {r.name}
                      {r.isSystem && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">{r.locked ? 'Built in · locked' : 'Built in'}</span>}
                    </p>
                    {r.description && <p className="text-xs text-slate-500 dark:text-slate-400">{r.description}</p>}
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {r.locked ? 'All permissions' : `${r.permissions.length} permission${r.permissions.length === 1 ? '' : 's'}`} · {r.userCount} {r.userCount === 1 ? 'person' : 'people'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => openForm(r)} className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">
                      <PencilSquareIcon className="h-4 w-4" aria-hidden="true" /> {r.locked ? 'View' : 'Edit'}
                    </button>
                    <button type="button" onClick={() => openRemove(r)} disabled={r.isSystem}
                      title={r.isSystem ? 'Built-in roles cannot be removed' : undefined} aria-label={`Remove ${r.name}`}
                      className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-red-900/20">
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
          {view.role && view.role.locked && (
            <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
              <LockClosedIcon className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> Super Admin is built in. It has every permission and cannot be changed or removed.
            </p>
          )}
          <div>
            <label className={label} htmlFor="role-name">Role name *</label>
            <input id="role-name" type="text" value={form.name} maxLength={NAME_MAX} disabled={Boolean(view.role && view.role.locked)} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'role-name-error' : undefined}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="input" placeholder="e.g. Sales Executive" autoFocus />
            {errors.name && <p id="role-name-error" role="alert" className="mt-1 text-xs text-red-600">{errors.name}</p>}
          </div>
          <div>
            <label className={label} htmlFor="role-description">Description</label>
            <input id="role-description" type="text" value={form.description} maxLength={DESCRIPTION_MAX} disabled={Boolean(view.role && view.role.locked)}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className="input" placeholder="What this role is for (optional)" />
            <p className="mt-1 text-xs text-slate-400">{form.description.length}/{DESCRIPTION_MAX}</p>
            {errors.description && <p role="alert" className="text-xs text-red-600">{errors.description}</p>}
          </div>

          {!(view.role && view.role.locked) && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className={label.replace(' mb-1', '')}>Permissions <span className="font-normal text-slate-400">({form.permissions.length} selected)</span></span>
                <button type="button" onClick={() => setForm((f) => ({ ...f, permissions: [] }))} className="text-xs font-medium text-slate-500 hover:text-slate-700">Clear all</button>
              </div>
              <div className="grid max-h-80 grid-cols-1 gap-3 overflow-y-auto pr-1 md:grid-cols-2">
                {AVAILABLE_PERMISSIONS.map((group) => {
                  const all = group.perms.every((p) => form.permissions.includes(p));
                  const some = group.perms.some((p) => form.permissions.includes(p));
                  return (
                    <div key={group.group} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-700/30">
                      <label className="mb-2 flex cursor-pointer items-center">
                        <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = some && !all; }} onChange={() => toggleGroup(group.perms)} className="mr-2.5 h-4 w-4 rounded border-slate-300 text-blue-600" />
                        <span className="mr-2" aria-hidden="true">{group.icon}</span>
                        <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">{group.group}</span>
                      </label>
                      <div className="ml-7 flex flex-wrap gap-1.5">
                        {group.perms.map((perm) => (
                          <button key={perm} type="button" aria-pressed={form.permissions.includes(perm)} onClick={() => toggle(perm)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${form.permissions.includes(perm) ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' : 'bg-white text-slate-500 hover:bg-slate-100 dark:bg-slate-600 dark:text-slate-400'}`}>
                            {perm.split('.')[1].replace('_', ' ')}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              {view.role && view.role.userCount > 0 && (
                <label className="mt-3 flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                  <input type="checkbox" checked={form.applyToUsers} onChange={(e) => setForm((f) => ({ ...f, applyToUsers: e.target.checked }))} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600" />
                  <span>Also apply these permissions to the {view.role.userCount} {view.role.userCount === 1 ? 'person who has' : 'people who have'} this role. Without this, they keep their current permissions; the change applies to new assignments and permission resets.</span>
                </label>
              )}
            </div>
          )}

          {formError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">{formError}</p>}
          <div className="flex justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-700">
            <button type="button" onClick={backToList} className="rounded-xl bg-slate-100 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300">{view.role && view.role.locked ? 'Back' : 'Cancel'}</button>
            {!(view.role && view.role.locked) && <button type="submit" disabled={busy} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">{busy ? 'Saving…' : view.role ? 'Save role' : 'Create role'}</button>}
          </div>
        </form>
      )}

      {view.name === 'remove' && (() => {
        const role = view.role;
        const targets = roles.filter((r) => r.key !== role.key && r.key !== 'superadmin');
        const needsTarget = role.userCount > 0;
        return (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 dark:text-slate-300">You are about to remove the role <strong>{role.name}</strong>. This cannot be undone.</p>
            {needsTarget ? (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-900/20">
                <p className="text-sm text-amber-800 dark:text-amber-200">{role.userCount} {role.userCount === 1 ? 'person has' : 'people have'} this role. Choose a role to move {role.userCount === 1 ? 'them' : 'them'} to. They will receive that role's permissions. Nobody is deleted.</p>
                <label className={label} htmlFor="reassign-to">Move them to</label>
                <select id="reassign-to" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)} className="input">
                  <option value="">Choose a role…</option>
                  {targets.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                </select>
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">Nobody has this role.</p>
            )}
            {formError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-200">{formError}</p>}
            <div className="flex justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-700">
              <button type="button" onClick={backToList} className="rounded-xl bg-slate-100 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300">Cancel</button>
              <button type="button" onClick={remove} disabled={busy || (needsTarget && !reassignTo)} className="rounded-xl bg-red-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
                {busy ? 'Removing…' : needsTarget ? `Move ${role.userCount} and remove “${role.name}”` : `Remove “${role.name}”`}
              </button>
            </div>
          </div>
        );
      })()}
    </Modal>
  );
};

export default ManageRolesModal;

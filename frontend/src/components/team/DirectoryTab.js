import React, { useCallback, useEffect, useState } from 'react';
import { MagnifyingGlassIcon, PencilIcon, PlusIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import DataState from '../analytics/DataState';
import { teamAPI, userAPI } from '../../services/api';
import { JOB_ROLES, jobRoleLabel } from '../../utils/jobRoles';

const ACCESS_LABEL = { superadmin: 'Super Admin', admin: 'Admin', fte: 'Full Time (FTE)', intern: 'Intern' };
const emptyForm = { firstName: '', lastName: '', email: '', phone: '', role: 'fte', jobRole: '', skills: '', password: '' };
const splitSkills = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

// The people directory: contact details, job role, access level and skills. Listing comes from /api/team/members (which
// needs team.view, not users.view). Adding and editing need users.create / users.edit. The access level can't be changed
// here (that lives in User Management): the edit form doesn't offer it.
const DirectoryTab = ({ can }) => {
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [jobRole, setJobRole] = useState('');
  const [modal, setModal] = useState(null); // null | { mode: 'create' } | { mode: 'edit', user }
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => { const t = setTimeout(() => setQ(search), 300); return () => clearTimeout(t); }, [search]);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    teamAPI.getMembers({ ...(q ? { q } : {}), ...(jobRole ? { jobRole } : {}) })
      .then((res) => setMembers(res.data.data))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the team directory.'))
      .finally(() => setLoading(false));
  }, [q, jobRole]);
  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setForm(emptyForm); setModal({ mode: 'create' }); };
  const openEdit = (user) => {
    setForm({ ...emptyForm, firstName: user.firstName, lastName: user.lastName, email: user.email, phone: user.phone || '', jobRole: user.jobRole || '', skills: (user.skills || []).join(', ') });
    setModal({ mode: 'edit', user });
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (modal.mode === 'create') {
        await userAPI.create({ ...form, skills: splitSkills(form.skills) });
        toast.success('Team member added');
      } else {
        // role is deliberately not sent: the server ignores it on this endpoint
        await userAPI.update(modal.user._id, { firstName: form.firstName, lastName: form.lastName, phone: form.phone, jobRole: form.jobRole, skills: splitSkills(form.skills) });
        toast.success('Team member updated');
      }
      setModal(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save this team member');
    } finally {
      setSaving(false);
    }
  };

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row">
          <div className="relative max-w-md flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email…" aria-label="Search the directory" className="input pl-10" />
          </div>
          <select value={jobRole} onChange={(e) => setJobRole(e.target.value)} aria-label="Filter by job role" className="input w-auto">
            <option value="">All job roles</option>
            {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </div>
        {can('users.create') && <button type="button" onClick={openCreate} className="btn btn-primary"><PlusIcon className="mr-2 h-5 w-5" />Add member</button>}
      </div>

      <DataState loading={loading} error={error} onRetry={load} empty={members.length === 0} emptyMessage="No team members match these filters.">
        <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/50">
              <tr>{['Name', 'Job role', 'Access level', 'Email', 'Phone', 'Skills', ''].map((h, i) => <th key={i} scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">{h || <span className="sr-only">Actions</span>}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white dark:divide-gray-700 dark:bg-gray-800">
              {members.map((u) => (
                <tr key={u._id}>
                  <th scope="row" className="px-3 py-2 text-left font-medium text-gray-900 dark:text-white">{u.firstName} {u.lastName}</th>
                  <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{jobRoleLabel(u.jobRole) || '—'}</td>
                  <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{ACCESS_LABEL[u.role] || u.role}</td>
                  <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{u.email}</td>
                  <td className="px-3 py-2 text-gray-700 dark:text-gray-200">{u.phone || '—'}</td>
                  <td className="px-3 py-2 text-gray-700 dark:text-gray-200">
                    {(u.skills || []).slice(0, 3).join(', ') || '—'}
                    {(u.skills || []).length > 3 && <span className="text-gray-400"> +{u.skills.length - 3}</span>}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {can('users.edit') && <button type="button" onClick={() => openEdit(u)} aria-label={`Edit ${u.firstName} ${u.lastName}`} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700"><PencilIcon className="h-4 w-4" /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DataState>

      <Modal isOpen={Boolean(modal)} onClose={() => setModal(null)} title={modal && modal.mode === 'create' ? 'Add Team Member' : 'Edit Team Member'} size="lg">
        {modal && (
          <form onSubmit={save} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div><label className={label}>First name *</label><input type="text" value={form.firstName} onChange={set('firstName')} className="input" required /></div>
              <div><label className={label}>Last name *</label><input type="text" value={form.lastName} onChange={set('lastName')} className="input" required /></div>
            </div>
            <div><label className={label}>Email *</label><input type="email" value={form.email} onChange={set('email')} className="input" required disabled={modal.mode === 'edit'} /></div>
            <div><label className={label}>Phone</label><input type="text" value={form.phone} onChange={set('phone')} className="input" /></div>
            {modal.mode === 'create' && (
              <div>
                <label className={label}>Access level *</label>
                <select value={form.role} onChange={set('role')} className="input">
                  <option value="fte">Full Time (FTE)</option>
                  <option value="admin">Admin</option>
                  <option value="intern">Intern</option>
                </select>
              </div>
            )}
            <div>
              <label className={label}>Job role</label>
              <select value={form.jobRole} onChange={set('jobRole')} className="input">
                <option value="">— None —</option>
                {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
              {modal.mode === 'edit' && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Change access level in User Management.</p>}
            </div>
            <div><label className={label}>Skills</label><input type="text" value={form.skills} onChange={set('skills')} className="input" placeholder="React, Node.js, MongoDB (comma separated)" /></div>
            {modal.mode === 'create' && <div><label className={label}>Password *</label><input type="password" value={form.password} onChange={set('password')} className="input" required minLength={6} autoComplete="new-password" /></div>}
            <div className="flex justify-end gap-3 border-t border-gray-200 pt-4 dark:border-gray-700">
              <button type="button" onClick={() => setModal(null)} className="btn btn-secondary">Cancel</button>
              <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving…' : modal.mode === 'create' ? 'Add member' : 'Save changes'}</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default DirectoryTab;

import React, { useState, useEffect } from 'react';
import {
  UserPlusIcon,
  PencilSquareIcon,
  TrashIcon,
  ShieldCheckIcon,
  ShieldExclamationIcon,
  MagnifyingGlassIcon,
  FunnelIcon,
  ArrowPathIcon,
  CheckCircleIcon,
  XCircleIcon,
  KeyIcon,
  UserCircleIcon
} from '@heroicons/react/24/outline';
import Modal from '../components/common/Modal';
import { adminAPI, userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { formatDate } from '../utils/dateUtils';
import { JOB_ROLES, jobRoleLabel } from '../utils/jobRoles';

import { BILLING_ENABLED } from '../config/features';

const BILLING_GROUPS = new Set(['Quotes', 'Invoices']);

const ALL_PERMISSION_GROUPS = [
  { group: 'Leads and Investors',  perms: ['leads.view', 'leads.create', 'leads.edit', 'leads.delete'] },
  { group: 'Clients', perms: ['clients.view', 'clients.create', 'clients.edit', 'clients.delete'] },
  { group: 'Credentials', icon: '🔑', perms: ['credentials.view', 'credentials.create', 'credentials.edit', 'credentials.delete'] },
  { group: 'Projects', perms: ['projects.view', 'projects.create', 'projects.edit', 'projects.delete'] },
  { group: 'Quotes', perms: ['quotes.view', 'quotes.create', 'quotes.edit', 'quotes.delete'] },
  { group: 'Invoices', icon: '💰', perms: ['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete'] },
  { group: 'Expenses', icon: '💳', perms: ['expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete'] },
  { group: 'Leave', icon: '🌴', perms: ['leaves.view', 'leaves.create', 'leaves.manage'] },
  { group: 'Broadcasts', icon: '📣', perms: ['broadcasts.view', 'broadcasts.create', 'broadcasts.edit', 'broadcasts.delete', 'broadcasts.send'] },
  { group: 'Calendar', icon: '📅', perms: ['calendar.view', 'calendar.create', 'calendar.edit', 'calendar.delete'] },
  { group: 'KPIs', icon: '🎯', perms: ['kpis.view_all', 'kpis.manage'] },
  { group: 'Reports', icon: '📊', perms: ['reports.view', 'reports.export'] },
  { group: 'Team', icon: '👥', perms: ['team.view', 'team.manage'] },
  { group: 'Settings', icon: '⚙️', perms: ['settings.view', 'settings.manage'] },
  { group: 'Users', icon: '🔐', perms: ['users.view', 'users.create', 'users.edit', 'users.delete'] }
];
// Quote/invoice permissions are hidden while billing is disconnected (an existing grant is left untouched).
const AVAILABLE_PERMISSIONS = ALL_PERMISSION_GROUPS.filter((g) => BILLING_ENABLED || !BILLING_GROUPS.has(g.group));

const ROLES = [
  { value: 'superadmin', label: 'Super Admin', color: 'from-red-500 to-rose-600', badge: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300', selected: 'border-red-500 bg-red-50/50 dark:bg-red-900/10', description: 'Full system access with delete privileges and user management' },
  { value: 'admin', label: 'Admin', color: 'from-purple-500 to-violet-600', badge: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300', selected: 'border-purple-500 bg-purple-50/50 dark:bg-purple-900/10', description: 'Full CRUD on every module except User Management and Settings (editable)' },
  { value: 'fte', label: 'Full Time (FTE)', color: 'from-emerald-500 to-teal-600', badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300', selected: 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-900/10', description: 'Leads, clients, projects, expenses, and leave (editable)' },
  { value: 'intern', label: 'Intern', color: 'from-slate-500 to-slate-600', badge: 'bg-slate-100 text-slate-800 dark:bg-slate-900/40 dark:text-slate-300', selected: 'border-slate-500 bg-slate-50/50 dark:bg-slate-900/10', description: 'Leads, clients, projects, and leave — permissions can be fine-tuned afterward (editable)' }
];

// Suggested permissions per role, used ONLY to pre-fill the create-user panel.
// Mirrors backend/utils/accessLevelDefaults.js (superadmin has none: it bypasses checks).
// What gets saved is whatever the panel shows at submit time.
const crud = (m) => [`${m}.view`, `${m}.create`, `${m}.edit`, `${m}.delete`];
const ROLE_DEFAULT_PERMISSIONS = {
  admin: [
    ...crud('leads'), ...crud('clients'), ...crud('credentials'), ...crud('projects'),
    ...crud('quotes'), ...crud('invoices'), ...crud('expenses'),
    'leaves.view', 'leaves.create', 'leaves.manage',
    'reports.view', 'reports.export',
    'team.view', 'team.manage',
    'kpis.view_all', 'kpis.manage'
  ],
  fte: [
    ...crud('leads'), ...crud('clients'), ...crud('projects'), ...crud('expenses'),
    'leaves.view', 'leaves.create'
  ],
  intern: [
    ...crud('leads'), ...crud('clients'), ...crud('projects'),
    'leaves.view', 'leaves.create'
  ],
  superadmin: []
};

const getRoleConfig = (role) => ROLES.find(r => r.value === role) || ROLES[2];

const UserManagement = () => {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [saving, setSaving] = useState(false);
  const [permsDirty, setPermsDirty] = useState(false);
  const [formData, setFormData] = useState({
    firstName: '', lastName: '', email: '', password: '',
    role: '', phone: '', department: '', jobRole: '', permissions: []
  });

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    try {
      const response = await adminAPI.getUsers({ limit: 100 });
      setUsers(response.data.data);
    } catch (error) {
      toast.error('Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setFormData({
      firstName: '', lastName: '', email: '', password: '',
      role: '', phone: '', department: '', jobRole: '', permissions: []
    });
    setPermsDirty(false);
  };

  // Selecting a role in the create form pre-fills the permissions panel with that
  // role's defaults. If the admin already edited the panel, confirm before discarding.
  const handleCreateRoleChange = (newRole) => {
    if (newRole === formData.role) return;
    if (permsDirty && !window.confirm('Changing the role will replace your permission edits with the defaults for the new role. Continue?')) return;
    setFormData(p => ({ ...p, role: newRole, permissions: (ROLE_DEFAULT_PERMISSIONS[newRole] || []).filter(perm => BILLING_ENABLED || !/^(quotes|invoices)\./.test(perm)) }));
    setPermsDirty(false);
  };

  const filteredUsers = users.filter(u => {
    const matchesSearch = !search ||
      `${u.firstName} ${u.lastName}`.toLowerCase().includes(search.toLowerCase()) ||
      u.email.toLowerCase().includes(search.toLowerCase());
    const matchesRole = !roleFilter || u.role === roleFilter;
    const matchesStatus = !statusFilter ||
      (statusFilter === 'active' ? u.isActive : !u.isActive);
    return matchesSearch && matchesRole && matchesStatus;
  });

  const stats = {
    total: users.length,
    active: users.filter(u => u.isActive).length,
    inactive: users.filter(u => !u.isActive).length,
    superadmins: users.filter(u => u.role === 'superadmin').length,
    admins: users.filter(u => u.role === 'admin').length
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    if (!formData.role) {
      toast.error('Please select an access level');
      return;
    }
    setSaving(true);
    try {
      await userAPI.create(formData);
      toast.success('User created successfully');
      setShowCreateModal(false);
      resetForm();
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  const openEditModal = (user) => {
    setEditingUser(user);
    setFormData({
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      password: '',
      role: user.role,
      phone: user.phone || '',
      department: user.department || '',
      jobRole: user.jobRole || '',
      permissions: user.permissions || []
    });
    setShowEditModal(true);
  };

  const openPermissionsModal = (user) => {
    setEditingUser(user);
    setFormData(prev => ({ ...prev, permissions: user.permissions || [] }));
    setShowPermissionsModal(true);
  };

  const handleUpdateUser = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...formData };
      if (!payload.password) delete payload.password;
      // Update the full profile first (includes any newly-entered required fields,
      // e.g. lastName) so the role-only update below never validates against
      // stale/incomplete data. See buildspec-12.
      await userAPI.update(editingUser._id, payload);
      if (payload.role !== editingUser.role) {
        await adminAPI.updateUserRole(editingUser._id, { role: payload.role });
      }
      toast.success('User updated successfully');
      setShowEditModal(false);
      setEditingUser(null);
      resetForm();
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePermissions = async () => {
    setSaving(true);
    try {
      await adminAPI.updatePermissions(editingUser._id, { permissions: formData.permissions });
      toast.success('Permissions updated');
      setShowPermissionsModal(false);
      setEditingUser(null);
      fetchUsers();
    } catch (error) {
      toast.error('Failed to update permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPermissions = async () => {
    setSaving(true);
    try {
      const res = await adminAPI.resetPermissions(editingUser._id);
      setFormData(prev => ({ ...prev, permissions: res.data.data.permissions }));
      toast.success('Permissions reset to Access Level defaults');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to reset permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (userId, isActive) => {
    try {
      await adminAPI.updateUserStatus(userId, { isActive: !isActive });
      toast.success(`User ${!isActive ? 'activated' : 'deactivated'}`);
      fetchUsers();
    } catch (error) {
      toast.error('Failed to update user status');
    }
  };

  const handleDeleteUser = async (userId, userName) => {
    if (!window.confirm(`Are you sure you want to delete ${userName}? This action cannot be undone.`)) return;
    try {
      await userAPI.delete(userId);
      toast.success('User deleted');
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete user');
    }
  };

  const togglePermission = (perm) => {
    setPermsDirty(true);
    setFormData(prev => ({
      ...prev,
      permissions: prev.permissions.includes(perm)
        ? prev.permissions.filter(p => p !== perm)
        : [...prev.permissions, perm]
    }));
  };

  const toggleGroupPermissions = (perms) => {
    const allSelected = perms.every(p => formData.permissions.includes(p));
    setPermsDirty(true);
    setFormData(prev => ({
      ...prev,
      permissions: allSelected
        ? prev.permissions.filter(p => !perms.includes(p))
        : [...new Set([...prev.permissions, ...perms])]
    }));
  };

  const selectAllPermissions = () => {
    const all = AVAILABLE_PERMISSIONS.flatMap(g => g.perms);
    setPermsDirty(true);
    setFormData(prev => ({ ...prev, permissions: all }));
  };

  const clearAllPermissions = () => {
    setPermsDirty(true);
    setFormData(prev => ({ ...prev, permissions: [] }));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-4 border-blue-600 border-t-transparent mx-auto"></div>
          <p className="mt-4 text-slate-500 font-medium">Loading users...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-xl bg-gradient-to-br from-red-500 to-rose-600 shadow-lg shadow-red-500/30">
              <ShieldCheckIcon className="h-7 w-7 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">User Management</h1>
              <p className="text-slate-500 dark:text-slate-400">Manage users, roles, and permissions</p>
            </div>
          </div>
        </div>
        <button
          onClick={() => { resetForm(); setShowCreateModal(true); }}
          className="flex items-center gap-2 px-5 py-3 bg-gradient-to-r from-blue-600 to-blue-700 text-white font-semibold rounded-xl hover:from-blue-700 hover:to-blue-800 transition-all duration-300 shadow-lg shadow-blue-600/30 hover:shadow-xl hover:-translate-y-0.5"
        >
          <UserPlusIcon className="h-5 w-5" />
          Create User
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        {[
          { label: 'Total Users', value: stats.total, color: 'from-slate-500 to-slate-600', shadow: 'shadow-slate-500/20' },
          { label: 'Active', value: stats.active, color: 'from-emerald-500 to-emerald-600', shadow: 'shadow-emerald-500/20' },
          { label: 'Inactive', value: stats.inactive, color: 'from-red-500 to-red-600', shadow: 'shadow-red-500/20' },
          { label: 'Super Admins', value: stats.superadmins, color: 'from-purple-500 to-purple-600', shadow: 'shadow-purple-500/20' },
          { label: 'Admins', value: stats.admins, color: 'from-blue-500 to-blue-600', shadow: 'shadow-blue-500/20' },
        ].map((stat) => (
          <div key={stat.label} className="bg-white dark:bg-slate-800 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-700">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{stat.label}</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{stat.value}</p>
            <div className={`h-1 w-12 rounded-full bg-gradient-to-r ${stat.color} mt-2`} />
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-700">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search users by name or email..."
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border-0 rounded-xl focus:ring-2 focus:ring-blue-500 transition-all placeholder-slate-400"
            />
          </div>
          <div className="flex gap-3">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-4 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border-0 rounded-xl focus:ring-2 focus:ring-blue-500"
            >
              <option value="">All Roles</option>
              {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-4 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border-0 rounded-xl focus:ring-2 focus:ring-blue-500"
            >
              <option value="">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <button onClick={fetchUsers} className="p-2.5 text-slate-500 hover:text-slate-700 dark:text-slate-400 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700">
              <ArrowPathIcon className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      {/* User Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {filteredUsers.map((u) => {
          const roleConfig = getRoleConfig(u.role);
          const isCurrentUser = u._id === currentUser._id;
          return (
            <div
              key={u._id}
              className={`group bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-xl hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-300 overflow-hidden ${
                !u.isActive ? 'opacity-60' : ''
              }`}
            >
              {/* Color bar */}
              <div className={`h-1.5 bg-gradient-to-r ${roleConfig.color}`} />

              <div className="p-5">
                {/* User info */}
                <div className="flex items-start gap-4">
                  <div className={`h-14 w-14 rounded-2xl bg-gradient-to-br ${roleConfig.color} flex items-center justify-center shadow-lg flex-shrink-0 group-hover:scale-105 transition-transform duration-300`}>
                    <span className="text-white font-bold text-lg">
                      {u.firstName?.[0]}{u.lastName?.[0]}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                        {u.firstName} {u.lastName}
                      </h3>
                      {isCurrentUser && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 rounded">YOU</span>
                      )}
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400 truncate">{u.email}</p>
                    <div className="flex items-center gap-2 mt-2">
                      <span className={`inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-lg ${roleConfig.badge}`}>
                        {u.role === 'superadmin' && <ShieldCheckIcon className="h-3.5 w-3.5 mr-1" />}
                        {roleConfig.label}
                      </span>
                      <span className={`inline-flex items-center px-2 py-1 text-xs font-medium rounded-lg ${
                        u.isActive
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                          : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                      }`}>
                        {u.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Details */}
                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-700/50 grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-slate-400 font-medium">Department</p>
                    <p className="text-slate-700 dark:text-slate-300 font-medium mt-0.5">{u.department || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Job role</p>
                    <p className="text-slate-700 dark:text-slate-300 font-medium mt-0.5">{jobRoleLabel(u.jobRole) || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Last Login</p>
                    <p className="text-slate-700 dark:text-slate-300 font-medium mt-0.5">
                      {formatDate(u.lastLogin, 'MMM d, h:mm a', 'Never')}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Phone</p>
                    <p className="text-slate-700 dark:text-slate-300 font-medium mt-0.5">{u.phone || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-medium">Permissions</p>
                    <p className="text-slate-700 dark:text-slate-300 font-medium mt-0.5">
                      {u.role === 'superadmin' ? 'All' : `${(u.permissions || []).length} granted`}
                    </p>
                  </div>
                </div>

                {/* Actions */}
                {!isCurrentUser && (
                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-700/50 flex items-center gap-2">
                    <button
                      onClick={() => openEditModal(u)}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/20 dark:hover:bg-blue-900/40 dark:text-blue-400 rounded-lg transition-colors"
                    >
                      <PencilSquareIcon className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      onClick={() => openPermissionsModal(u)}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-purple-600 bg-purple-50 hover:bg-purple-100 dark:bg-purple-900/20 dark:hover:bg-purple-900/40 dark:text-purple-400 rounded-lg transition-colors"
                    >
                      <KeyIcon className="h-3.5 w-3.5" />
                      Permissions
                    </button>
                    <button
                      onClick={() => handleStatusToggle(u._id, u.isActive)}
                      className={`flex items-center justify-center p-2 rounded-lg transition-colors ${
                        u.isActive
                          ? 'text-amber-600 bg-amber-50 hover:bg-amber-100 dark:bg-amber-900/20 dark:hover:bg-amber-900/40 dark:text-amber-400'
                          : 'text-emerald-600 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-900/20 dark:hover:bg-emerald-900/40 dark:text-emerald-400'
                      }`}
                      title={u.isActive ? 'Deactivate' : 'Activate'}
                    >
                      {u.isActive ? <XCircleIcon className="h-4 w-4" /> : <CheckCircleIcon className="h-4 w-4" />}
                    </button>
                    <button
                      onClick={() => handleDeleteUser(u._id, `${u.firstName} ${u.lastName}`)}
                      className="flex items-center justify-center p-2 text-red-600 bg-red-50 hover:bg-red-100 dark:bg-red-900/20 dark:hover:bg-red-900/40 dark:text-red-400 rounded-lg transition-colors"
                      title="Delete"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {filteredUsers.length === 0 && (
        <div className="text-center py-12">
          <UserCircleIcon className="h-16 w-16 text-slate-300 mx-auto" />
          <p className="text-slate-500 mt-3 font-medium">No users found</p>
          <p className="text-slate-400 text-sm mt-1">Try adjusting your search or filters</p>
        </div>
      )}

      {/* ========== CREATE USER MODAL ========== */}
      <Modal isOpen={showCreateModal} onClose={() => setShowCreateModal(false)} title="Create New User" size="xl">
        <form onSubmit={handleCreateUser} autoComplete="off">
          {/* Decoy fields prevent Chrome from autofilling the real email/password
              with the logged-in admin's saved credentials. */}
          <input type="text" name="fake-username" autoComplete="username" tabIndex={-1} aria-hidden="true" className="hidden" />
          <input type="password" name="fake-password" autoComplete="current-password" tabIndex={-1} aria-hidden="true" className="hidden" />
          <div className={`grid grid-cols-1 gap-6 ${formData.role ? 'lg:grid-cols-2' : ''}`}>
            {/* Left: Basic Info */}
            <div className="space-y-4">
              <h4 className="text-sm font-semibold text-slate-500 uppercase tracking-wider">Basic Information</h4>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">First Name *</label>
                  <input type="text" autoComplete="off" value={formData.firstName} onChange={(e) => setFormData(p => ({ ...p, firstName: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" required />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Last Name *</label>
                  <input type="text" autoComplete="off" value={formData.lastName} onChange={(e) => setFormData(p => ({ ...p, lastName: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" required />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email *</label>
                <input type="email" autoComplete="off" value={formData.email} onChange={(e) => setFormData(p => ({ ...p, email: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Password *</label>
                <input type="password" autoComplete="new-password" value={formData.password} onChange={(e) => setFormData(p => ({ ...p, password: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" required minLength={6} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Phone</label>
                  <input type="text" autoComplete="off" value={formData.phone} onChange={(e) => setFormData(p => ({ ...p, phone: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Role</label>
                  <input type="text" autoComplete="off" value={formData.department} onChange={(e) => setFormData(p => ({ ...p, department: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                </div>
              </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Job role <span className="font-normal text-slate-400">(sets which KPIs they get)</span></label>
              <select value={formData.jobRole} onChange={(e) => setFormData(p => ({ ...p, jobRole: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                <option value="">— None —</option>
                {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
            </div>

              <h4 className="text-sm font-semibold text-slate-500 uppercase tracking-wider pt-2">Access Level *</h4>
              <div className="space-y-2">
                {ROLES.map(role => (
                  <label key={role.value} className={`flex items-center p-3 rounded-xl border-2 cursor-pointer transition-all duration-200 ${
                    formData.role === role.value
                      ? `${role.selected} shadow-sm`
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}>
                    <input type="radio" name="role" value={role.value} checked={formData.role === role.value} onChange={(e) => handleCreateRoleChange(e.target.value)} className="sr-only" />
                    <div className={`h-8 w-8 rounded-lg bg-gradient-to-br ${role.color} flex items-center justify-center mr-3 flex-shrink-0`}>
                      <ShieldCheckIcon className="h-4 w-4 text-white" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{role.label}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{role.description}</p>
                    </div>
                    {formData.role === role.value && (
                      <CheckCircleIcon className="h-5 w-5 text-blue-500 flex-shrink-0" />
                    )}
                  </label>
                ))}
              </div>
            </div>

            {/* Right: Permissions — hidden until a role is selected */}
            {formData.role && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-semibold text-slate-500 uppercase tracking-wider">Permissions</h4>
                {formData.role !== 'superadmin' && (
                  <div className="flex gap-2">
                    <button type="button" onClick={selectAllPermissions} className="text-xs text-blue-600 hover:text-blue-800 font-medium">Select All</button>
                    <span className="text-slate-300">|</span>
                    <button type="button" onClick={clearAllPermissions} className="text-xs text-slate-500 hover:text-slate-700 font-medium">Clear</button>
                  </div>
                )}
              </div>

              {formData.role === 'superadmin' ? (
                <div className="flex flex-col items-center justify-center h-64 bg-slate-50 dark:bg-slate-700/30 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700">
                  <ShieldExclamationIcon className="h-12 w-12 text-red-400" />
                  <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-300">Full Access</p>
                  <p className="text-xs text-slate-500 mt-1">Super Admin has all permissions by default</p>
                </div>
              ) : (
                <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
                  {AVAILABLE_PERMISSIONS.map(group => {
                    const allSelected = group.perms.every(p => formData.permissions.includes(p));
                    const someSelected = group.perms.some(p => formData.permissions.includes(p));
                    return (
                      <div key={group.group} className="bg-slate-50 dark:bg-slate-700/30 rounded-xl p-3">
                        <label className="flex items-center cursor-pointer mb-2">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            ref={el => { if (el) el.indeterminate = someSelected && !allSelected; }}
                            onChange={() => toggleGroupPermissions(group.perms)}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 mr-2.5"
                          />
                          <span className="mr-2">{group.icon}</span>
                          <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">{group.group}</span>
                          <span className="ml-auto text-xs text-slate-400">
                            {group.perms.filter(p => formData.permissions.includes(p)).length}/{group.perms.length}
                          </span>
                        </label>
                        <div className="flex flex-wrap gap-1.5 ml-7">
                          {group.perms.map(perm => {
                            const action = perm.split('.')[1];
                            const isSelected = formData.permissions.includes(perm);
                            return (
                              <button
                                key={perm}
                                type="button"
                                onClick={() => togglePermission(perm)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all duration-200 ${
                                  isSelected
                                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 shadow-sm'
                                    : 'bg-white dark:bg-slate-600 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-500'
                                }`}
                              >
                                {action}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            )}
          </div>

          <div className="flex justify-between items-center pt-6 mt-6 border-t border-slate-200 dark:border-slate-700">
            <p className="text-xs text-slate-400">
              {formData.role && formData.role !== 'superadmin' && `${formData.permissions.length} permissions selected`}
            </p>
            <div className="flex gap-3">
              <button type="button" onClick={() => setShowCreateModal(false)} className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600 rounded-xl transition-colors">Cancel</button>
              <button type="submit" disabled={saving} className="px-5 py-2.5 text-sm font-medium text-white bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 rounded-xl shadow-lg shadow-blue-600/30 transition-all disabled:opacity-50">
                {saving ? 'Creating...' : 'Create User'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* ========== EDIT USER MODAL ========== */}
      <Modal isOpen={showEditModal} onClose={() => { setShowEditModal(false); setEditingUser(null); }} title={`Edit User`} size="lg">
        <form onSubmit={handleUpdateUser} autoComplete="off">
          <input type="text" name="fake-username" autoComplete="username" tabIndex={-1} aria-hidden="true" className="hidden" />
          <input type="password" name="fake-password" autoComplete="current-password" tabIndex={-1} aria-hidden="true" className="hidden" />
          <div className="space-y-4">
            <div className="flex items-center gap-4 p-4 bg-slate-50 dark:bg-slate-700/30 rounded-xl">
              <div className={`h-12 w-12 rounded-xl bg-gradient-to-br ${getRoleConfig(formData.role).color} flex items-center justify-center`}>
                <span className="text-white font-bold">{editingUser?.firstName?.[0]}{editingUser?.lastName?.[0]}</span>
              </div>
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">{editingUser?.firstName} {editingUser?.lastName}</p>
                <p className="text-sm text-slate-500">{editingUser?.email}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">First Name *</label>
                <input type="text" autoComplete="off" value={formData.firstName} onChange={(e) => setFormData(p => ({ ...p, firstName: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Last Name *</label>
                <input type="text" autoComplete="off" value={formData.lastName} onChange={(e) => setFormData(p => ({ ...p, lastName: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" required />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email *</label>
              <input type="email" autoComplete="off" value={formData.email} onChange={(e) => setFormData(p => ({ ...p, email: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" required />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">New Password (leave blank to keep current)</label>
              <input type="password" autoComplete="new-password" value={formData.password} onChange={(e) => setFormData(p => ({ ...p, password: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" minLength={6} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Phone</label>
                <input type="text" autoComplete="off" value={formData.phone} onChange={(e) => setFormData(p => ({ ...p, phone: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Role</label>
                <input type="text" autoComplete="off" value={formData.department} onChange={(e) => setFormData(p => ({ ...p, department: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Job role <span className="font-normal text-slate-400">(sets which KPIs they get)</span></label>
              <select value={formData.jobRole} onChange={(e) => setFormData(p => ({ ...p, jobRole: e.target.value }))} className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                <option value="">— None —</option>
                {JOB_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Access Level</label>
              <div className="space-y-2">
                {ROLES.map(role => (
                  <label key={role.value} className={`flex items-center p-3 rounded-xl border-2 cursor-pointer transition-all duration-200 ${
                    formData.role === role.value
                      ? `${role.selected} shadow-sm`
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}>
                    <input type="radio" name="editRole" value={role.value} checked={formData.role === role.value} onChange={(e) => setFormData(p => ({ ...p, role: e.target.value }))} className="sr-only" />
                    <div className={`h-8 w-8 rounded-lg bg-gradient-to-br ${role.color} flex items-center justify-center mr-3 flex-shrink-0`}>
                      <ShieldCheckIcon className="h-4 w-4 text-white" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{role.label}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{role.description}</p>
                    </div>
                    {formData.role === role.value && (
                      <CheckCircleIcon className="h-5 w-5 text-blue-500 flex-shrink-0" />
                    )}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-6 mt-6 border-t border-slate-200 dark:border-slate-700">
            <button type="button" onClick={() => { setShowEditModal(false); setEditingUser(null); }} className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 rounded-xl transition-colors">Cancel</button>
            <button type="submit" disabled={saving} className="px-5 py-2.5 text-sm font-medium text-white bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 rounded-xl shadow-lg shadow-blue-600/30 transition-all disabled:opacity-50">
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ========== PERMISSIONS MODAL ========== */}
      <Modal isOpen={showPermissionsModal} onClose={() => { setShowPermissionsModal(false); setEditingUser(null); }} title={`Permissions — ${editingUser?.firstName} ${editingUser?.lastName}`} size="lg">
        <div>
          {editingUser?.role === 'superadmin' ? (
            <div className="flex flex-col items-center justify-center py-12">
              <ShieldExclamationIcon className="h-16 w-16 text-red-400" />
              <p className="mt-4 text-lg font-semibold text-slate-700 dark:text-slate-300">Full Access</p>
              <p className="text-sm text-slate-500 mt-1">Super Admin has all permissions by default</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between mb-4">
                <p className="text-sm text-slate-500">{formData.permissions.length} permissions granted</p>
                <div className="flex gap-2">
                  <button type="button" onClick={handleResetPermissions} className="text-xs text-emerald-600 hover:text-emerald-800 font-medium px-3 py-1.5 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg">Reset to Defaults</button>
                  <button onClick={selectAllPermissions} className="text-xs text-blue-600 hover:text-blue-800 font-medium px-3 py-1.5 bg-blue-50 dark:bg-blue-900/20 rounded-lg">Select All</button>
                  <button onClick={clearAllPermissions} className="text-xs text-slate-500 hover:text-slate-700 font-medium px-3 py-1.5 bg-slate-100 dark:bg-slate-700 rounded-lg">Clear All</button>
                </div>
              </div>
              <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1">
                {AVAILABLE_PERMISSIONS.map(group => {
                  const allSelected = group.perms.every(p => formData.permissions.includes(p));
                  const someSelected = group.perms.some(p => formData.permissions.includes(p));
                  return (
                    <div key={group.group} className="bg-slate-50 dark:bg-slate-700/30 rounded-xl p-3">
                      <label className="flex items-center cursor-pointer mb-2">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          ref={el => { if (el) el.indeterminate = someSelected && !allSelected; }}
                          onChange={() => toggleGroupPermissions(group.perms)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 mr-2.5"
                        />
                        <span className="mr-2">{group.icon}</span>
                        <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">{group.group}</span>
                        <span className="ml-auto text-xs text-slate-400">
                          {group.perms.filter(p => formData.permissions.includes(p)).length}/{group.perms.length}
                        </span>
                      </label>
                      <div className="flex flex-wrap gap-1.5 ml-7">
                        {group.perms.map(perm => {
                          const action = perm.split('.')[1];
                          const isSelected = formData.permissions.includes(perm);
                          return (
                            <button
                              key={perm}
                              type="button"
                              onClick={() => togglePermission(perm)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all duration-200 ${
                                isSelected
                                  ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 shadow-sm'
                                  : 'bg-white dark:bg-slate-600 text-slate-500 dark:text-slate-400 hover:bg-slate-100'
                              }`}
                            >
                              {action}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="flex justify-end gap-3 pt-6 mt-6 border-t border-slate-200 dark:border-slate-700">
            <button onClick={() => { setShowPermissionsModal(false); setEditingUser(null); }} className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 rounded-xl transition-colors">Cancel</button>
            {editingUser?.role !== 'superadmin' && (
              <button onClick={handleSavePermissions} disabled={saving} className="px-5 py-2.5 text-sm font-medium text-white bg-gradient-to-r from-purple-600 to-purple-700 hover:from-purple-700 hover:to-purple-800 rounded-xl shadow-lg shadow-purple-600/30 transition-all disabled:opacity-50">
                {saving ? 'Saving...' : 'Save Permissions'}
              </button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default UserManagement;

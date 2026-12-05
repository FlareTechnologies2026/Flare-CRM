import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, BellIcon, KeyIcon, UserCircleIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../context/AuthContext';
import PillTabs from '../components/ui/PillTabs';
import toast from 'react-hot-toast';

const label = 'mb-1.5 ml-3 block text-xs font-medium text-slate-500 dark:text-slate-400';
const Panel = ({ title, hint, children }) => (
  <section className="glass max-w-2xl rounded-3xl p-6">
    <h2 className="text-lg font-semibold tracking-tight text-ink dark:text-white">{title}</h2>
    {hint && <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{hint}</p>}
    <div className="mt-5">{children}</div>
  </section>
);

// An on/off switch (role="switch"), the pill version of a checkbox
const Switch = ({ id, checked, onChange, disabled }) => (
  <button
    id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:opacity-50 ${checked ? 'bg-ink dark:bg-white' : 'bg-slate-300 dark:bg-white/20'}`}
  >
    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform dark:bg-ink ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
  </button>
);

const Profile = () => {
  const navigate = useNavigate();
  const { user, updateProfile, updatePassword, updatePreferences } = useAuth();
  const [activeTab, setActiveTab] = useState('profile');
  const [profileData, setProfileData] = useState({
    firstName: user?.firstName || '',
    lastName: user?.lastName || '',
    email: user?.email || '',
    phone: user?.phone || ''
  });
  const [passwordData, setPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [saving, setSaving] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const remindersOn = user?.kpiReminderEmails !== false;

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProfile(profileData);
      toast.success('Profile updated successfully');
    } catch (error) {
      toast.error('Failed to update profile');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    if (passwordData.newPassword.length < 6) {
      toast.error('Password must be at least 6 characters');
      return;
    }
    setSaving(true);
    try {
      await updatePassword(passwordData.currentPassword, passwordData.newPassword);
      toast.success('Password updated successfully');
      setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (error) {
      toast.error('Failed to update password');
    } finally {
      setSaving(false);
    }
  };

  const toggleReminders = async (on) => {
    setSavingPrefs(true);
    try {
      await updatePreferences({ kpiReminderEmails: on });
      toast.success(on ? 'KPI reminder emails are on' : 'KPI reminder emails are off');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not save the setting');
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => navigate(-1)} className="icon-btn" aria-label="Back">
          <ArrowLeftIcon className="h-5 w-5" />
        </button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink dark:text-white">Your profile</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Manage your account settings</p>
        </div>
      </div>

      <div className="glass flex max-w-2xl items-center gap-4 rounded-full py-2 pl-2 pr-6">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-ink text-lg font-semibold text-white dark:bg-white dark:text-ink" aria-hidden="true">
          {user?.firstName?.[0]}{user?.lastName?.[0]}
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink dark:text-white">{user?.firstName} {user?.lastName}</p>
          <p className="truncate text-sm capitalize text-slate-500 dark:text-slate-400">{user?.roleName || user?.role?.replace('_', ' ')}</p>
        </div>
      </div>

      <PillTabs label="Profile sections" value={activeTab} onChange={setActiveTab} options={[
        { key: 'profile', label: <span className="inline-flex items-center gap-1.5"><UserCircleIcon className="h-4 w-4" aria-hidden="true" />Details</span> },
        { key: 'notifications', label: <span className="inline-flex items-center gap-1.5"><BellIcon className="h-4 w-4" aria-hidden="true" />Notifications</span> },
        { key: 'password', label: <span className="inline-flex items-center gap-1.5"><KeyIcon className="h-4 w-4" aria-hidden="true" />Password</span> }
      ]} />

      {activeTab === 'profile' && (
        <Panel title="Profile information">
          <form onSubmit={handleProfileSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="pf-first" className={label}>First name</label>
                <input id="pf-first" type="text" value={profileData.firstName} onChange={(e) => setProfileData({ ...profileData, firstName: e.target.value })} className="input" required />
              </div>
              <div>
                <label htmlFor="pf-last" className={label}>Last name</label>
                <input id="pf-last" type="text" value={profileData.lastName} onChange={(e) => setProfileData({ ...profileData, lastName: e.target.value })} className="input" required />
              </div>
            </div>
            <div>
              <label htmlFor="pf-email" className={label}>Email</label>
              <input id="pf-email" type="email" value={profileData.email} onChange={(e) => setProfileData({ ...profileData, email: e.target.value })} className="input" required />
            </div>
            <div>
              <label htmlFor="pf-phone" className={label}>Phone</label>
              <input id="pf-phone" type="text" value={profileData.phone} onChange={(e) => setProfileData({ ...profileData, phone: e.target.value })} className="input" />
            </div>
            <div className="pt-2">
              <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving...' : 'Save changes'}</button>
            </div>
          </form>
        </Panel>
      )}

      {activeTab === 'notifications' && (
        <Panel title="Email notifications" hint="Choose which emails Flare CRM sends you.">
          <div className="flex items-start justify-between gap-4 rounded-3xl border border-white/80 bg-white/70 p-4 dark:border-white/[0.06] dark:bg-white/[0.04]">
            <div>
              <label htmlFor="pf-kpi-reminders" className="font-medium text-ink dark:text-white">KPI reminders and alerts</label>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                Morning emails when a KPI is due soon, has not been updated for a while or is off track, when a goal needs a check-in, and the Monday team digest for managers.
              </p>
            </div>
            <Switch id="pf-kpi-reminders" checked={remindersOn} onChange={toggleReminders} disabled={savingPrefs} />
          </div>
        </Panel>
      )}

      {activeTab === 'password' && (
        <Panel title="Change password">
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div>
              <label htmlFor="pf-current" className={label}>Current password</label>
              <input id="pf-current" type="password" autoComplete="current-password" value={passwordData.currentPassword} onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })} className="input" required />
            </div>
            <div>
              <label htmlFor="pf-new" className={label}>New password</label>
              <input id="pf-new" type="password" autoComplete="new-password" value={passwordData.newPassword} onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })} className="input" required minLength={6} />
            </div>
            <div>
              <label htmlFor="pf-confirm" className={label}>Confirm new password</label>
              <input id="pf-confirm" type="password" autoComplete="new-password" value={passwordData.confirmPassword} onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })} className="input" required minLength={6} />
            </div>
            <div className="pt-2">
              <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Updating...' : 'Update password'}</button>
            </div>
          </form>
        </Panel>
      )}
    </div>
  );
};

export default Profile;

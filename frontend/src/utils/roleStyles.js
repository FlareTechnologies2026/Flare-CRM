// How a role looks in User Management. The built-in roles keep their familiar colours; roles an admin creates all use
// the same neutral blue, since their colours can't be configured.
const STYLES = {
  superadmin: { color: 'from-red-500 to-rose-600', badge: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300', selected: 'border-red-500 bg-red-50/50 dark:bg-red-900/10' },
  admin: { color: 'from-purple-500 to-violet-600', badge: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300', selected: 'border-purple-500 bg-purple-50/50 dark:bg-purple-900/10' },
  fte: { color: 'from-emerald-500 to-teal-600', badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300', selected: 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-900/10' },
  intern: { color: 'from-slate-500 to-slate-600', badge: 'bg-slate-100 text-slate-800 dark:bg-slate-900/40 dark:text-slate-300', selected: 'border-slate-500 bg-slate-50/50 dark:bg-slate-900/10' },
};
const CUSTOM = { color: 'from-blue-500 to-indigo-600', badge: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300', selected: 'border-blue-500 bg-blue-50/50 dark:bg-blue-900/10' };

export const roleStyle = (key) => STYLES[key] || CUSTOM;

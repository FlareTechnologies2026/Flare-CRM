// Labels and colours for goals (the server decides every value; these only render it)
export const CHECK_IN = {
  on_track: { label: 'On track', cls: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200' },
  caution: { label: 'Caution', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200' },
  off_track: { label: 'Off track', cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' }
};
export const CLOSED = {
  achieved: { label: 'Achieved', cls: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200' },
  missed: { label: 'Missed', cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' },
  dropped: { label: 'Dropped', cls: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200' }
};
export const goalState = (g) => (g.status !== 'active' ? CLOSED[g.status]
  : g.lastCheckIn ? CHECK_IN[g.lastCheckIn.status] : { label: 'No check-in yet', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' });
export const Pill = ({ meta }) => <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${meta.cls}`}>{meta.label}</span>;
export const personName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : 'Unknown');

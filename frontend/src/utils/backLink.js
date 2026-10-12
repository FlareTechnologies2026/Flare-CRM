// Where "Back" goes on a page reached from Team or Reports. `from` comes from the URL, so it is only trusted when it
// is a same-site relative path (starts with one "/", never "//" or a backslash).
export const isSafeRelativePath = (value) =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\');

export function backTarget(from, fallback = { to: '/kpis', label: 'Back to KPIs' }) {
  if (!isSafeRelativePath(from)) return fallback;
  if (from === '/team' || from.startsWith('/team/') || from.startsWith('/team?')) return { to: from, label: 'Back to Team' };
  if (from === '/reports' || from.startsWith('/reports?') || from.startsWith('/reports/')) return { to: from, label: 'Back to Reports' };
  return fallback;
}

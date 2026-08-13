import { format as formatDateFns } from 'date-fns';

/**
 * Safely formats a date value for display. Returns `fallback` instead of throwing
 * when the value is missing, null, empty, or cannot be parsed into a valid date,
 * which date-fns's format() does not handle (it throws RangeError: Invalid time value).
 *
 * @param {string|number|Date|null|undefined} value
 * @param {string} formatStr - date-fns format string, e.g. 'MMM d, yyyy'
 * @param {string} [fallback='—'] - text shown when value is missing/invalid
 * @returns {string}
 */
export function formatDate(value, formatStr, fallback = '—') {
  if (!value) return fallback;
  const d = new Date(value);
  if (isNaN(d.getTime())) return fallback;
  return formatDateFns(d, formatStr);
}

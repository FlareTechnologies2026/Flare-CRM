// The company holiday calendar (data/holidays.json). Pure: no database, no environment, nothing happens on import beyond
// validating the data. All dates are IST date keys ('YYYY-MM-DD'). To add or revise holidays, edit the JSON file (and its
// calendarVersion); existing leave is never recomputed, because stored days are snapshots.
const { isDateKey } = require('../utils/istDate');

const TYPES = ['Festival', 'National', 'State'];

// Throws on bad data, so a typo in the JSON fails loudly (and in tests) instead of silently miscounting leave.
function validateCalendar(data) {
  const fail = (msg) => { throw new Error(`holidays.json: ${msg}`); };
  if (!data || typeof data !== 'object') fail('missing data');
  if (!data.calendarVersion || typeof data.calendarVersion !== 'string') fail('calendarVersion is required');
  const cov = data.coverage || {};
  if (!isDateKey(cov.from) || !isDateKey(cov.to) || cov.from > cov.to) fail('coverage needs valid from and to dates');
  if (!Array.isArray(data.holidays)) fail('holidays must be a list');
  const seen = new Set();
  for (const h of data.holidays) {
    if (!h || !isDateKey(h.date)) fail(`invalid date ${h && h.date}`);
    if (!h.name || !String(h.name).trim()) fail(`${h.date} has no name`);
    if (!TYPES.includes(h.type)) fail(`${h.date} has an unknown type`);
    if (seen.has(h.date)) fail(`duplicate date ${h.date}`);
    if (h.date < cov.from || h.date > cov.to) fail(`${h.date} is outside the coverage`);
    seen.add(h.date);
  }
  return data;
}

// Builds a lookup from a calendar. Exported so tests can check validation and lookups with their own data.
function createCalendar(raw) {
  const data = validateCalendar(raw);
  const list = [...data.holidays].sort((a, b) => (a.date < b.date ? -1 : 1)).map((h) => ({ date: h.date, name: h.name, type: h.type, ...(h.note ? { note: h.note } : {}) }));
  const byDate = new Map(list.map((h) => [h.date, h]));
  return {
    calendarVersion: data.calendarVersion,
    source: data.source || '',
    coverage: { from: data.coverage.from, to: data.coverage.to },
    isHoliday: (key) => byDate.has(key),
    getHoliday: (key) => byDate.get(key) || null,
    getHolidays: (year) => (year == null ? list : list.filter((h) => h.date.startsWith(`${year}-`))),
    // true when the range runs past the last day this calendar covers (later holidays are not known yet)
    extendsBeyondCoverage: (startKey, endKey) => endKey > data.coverage.to
  };
}

const calendar = createCalendar(require('../data/holidays.json'));

module.exports = { ...calendar, createCalendar, validateCalendar };

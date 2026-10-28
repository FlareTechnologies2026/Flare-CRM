// Expense reporting periods, always in IST: the 1st to the 15th, and the 16th to the last day of the month.
// Built on whole-day IST date keys ('YYYY-MM-DD') from istDate.js, never on server-local time. `start` / `end` are the
// UTC instants of the IST day boundaries, as [start, end).
const { todayKey, addDays, istDayRange } = require('./istDate');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n) => String(n).padStart(2, '0');
const parts = (key) => ({ y: Number(key.slice(0, 4)), m: Number(key.slice(5, 7)), d: Number(key.slice(8, 10)) });
const lastDayOfMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based
const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const labelOf = (startKey, endKey) => {
  const s = parts(startKey);
  const e = parts(endKey);
  return `${s.d} ${MONTHS[s.m - 1]} ${s.y} to ${e.d} ${MONTHS[e.m - 1]} ${e.y}`;
};

function build(startKey, endKey) {
  return {
    startKey,
    endKey,
    key: `${startKey}_${endKey}`,
    label: labelOf(startKey, endKey),
    start: istDayRange(startKey).start,
    end: istDayRange(endKey).end
  };
}

// Any custom inclusive range of date keys, in the same shape.
const periodFromKeys = (startKey, endKey) => build(startKey, endKey);

// The period that contains an IST date key.
function periodContaining(key) {
  const { y, m, d } = parts(key);
  return d <= 15 ? build(keyOf(y, m, 1), keyOf(y, m, 15)) : build(keyOf(y, m, 16), keyOf(y, m, lastDayOfMonth(y, m)));
}

// The most recent period that has fully ended before the IST date `key`.
function lastCompletedPeriod(key) {
  const { y, m, d } = parts(key);
  if (d > 15) return build(keyOf(y, m, 1), keyOf(y, m, 15));
  const prevLast = addDays(keyOf(y, m, 1), -1); // last day of the previous month, handles January
  const p = parts(prevLast);
  return build(keyOf(p.y, p.m, 16), prevLast);
}

// The Finance report period due on a run date: on the 1st, the 16th to the end of last month; on the 16th, the 1st to
// the 15th of this month. Any other day: null (nothing is due).
function financePeriodDueOn(key) {
  const { d } = parts(key);
  if (d !== 1 && d !== 16) return null;
  return lastCompletedPeriod(key);
}

const currentPeriod = (now = new Date()) => periodContaining(todayKey(now));

module.exports = { periodContaining, lastCompletedPeriod, financePeriodDueOn, currentPeriod, periodFromKeys, lastDayOfMonth };

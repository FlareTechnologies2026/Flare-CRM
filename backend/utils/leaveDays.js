// Inclusive business-day count, excluding Sundays only (day 0 in JS getDay()).
// Saturdays (6) count as working days per company policy.
function countBusinessDays(startDate, endDate) {
  const start = new Date(startDate); start.setHours(0, 0, 0, 0);
  const end = new Date(endDate);     end.setHours(0, 0, 0, 0);
  if (end < start) return 0;
  let count = 0;
  const cur = new Date(start);
  while (cur <= end) {
    if (cur.getDay() !== 0) count++; // skip Sundays
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

// Month key a leave is attributed to (start date's month), e.g. "2026-08".
function attributedMonthKey(startDate) {
  const d = new Date(startDate);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const MONTHLY_PAID_ALLOWANCE = 2;

// ---- IST date-key based rules (the source of truth for the Leaves module) ----------------------------------------
// Everything below works on 'YYYY-MM-DD' IST date keys. Sundays are off, Saturdays are working days; this is the only place
// that rule lives. (There is no company-holiday concept in the CRM.)
const { addDays, daysBetween, monthKeyOf, weekdayOf } = require('./istDate');

// A working day is Monday to Saturday that is not a paid company holiday (services/holidays.js). A holiday that falls on a
// Sunday is excluded once, as a Sunday. This is the single predicate every day count and the month-end window use.
const holidays = require('../services/holidays');
const isWorkingDay = (key) => weekdayOf(key) !== 0 && !holidays.isHoliday(key);

// Working days per month ('YYYY-MM') for the inclusive range, months with no working day left out.
// Returns { days, monthDays: [{ month, days }] }.
function workingDaySplit(startKey, endKey) {
  const byMonth = new Map();
  let days = 0;
  const span = daysBetween(startKey, endKey);
  for (let i = 0; i <= span; i += 1) {
    const key = addDays(startKey, i);
    if (!isWorkingDay(key)) continue;
    days += 1;
    byMonth.set(monthKeyOf(key), (byMonth.get(monthKeyOf(key)) || 0) + 1);
  }
  return { days, monthDays: [...byMonth.entries()].map(([month, d]) => ({ month, days: d })) };
}

module.exports = { isWorkingDay, workingDaySplit, countBusinessDays, attributedMonthKey, MONTHLY_PAID_ALLOWANCE };

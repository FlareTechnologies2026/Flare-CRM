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

module.exports = { countBusinessDays, attributedMonthKey, MONTHLY_PAID_ALLOWANCE };

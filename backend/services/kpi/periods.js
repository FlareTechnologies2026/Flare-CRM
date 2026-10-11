// Reporting periods in IST. Pure: no database, no clock (callers pass the instant). Every KPI period boundary in the
// app comes from here. India has no daylight saving, so a fixed UTC+05:30 offset is exact.
//
// Algorithm: shift the instant by +330 minutes, read the calendar fields with the UTC getters (that is the IST calendar),
// find the IST boundary, then shift back to a real UTC instant. Periods are half-open: [start, end).
const IST_OFFSET_MINUTES = 330;
const FY_START_MONTH = 4; // April: Indian financial year
const FREQUENCIES = ['weekly', 'monthly', 'quarterly'];

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const OFFSET_MS = IST_OFFSET_MINUTES * MINUTE_MS;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));

// The IST calendar fields of an instant
function istParts(instant) {
  const d = new Date(new Date(instant).getTime() + OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay() };
}

// Midnight IST of a calendar date (month/day may overflow, like Date.UTC) as a UTC instant
const fromIst = (y, m, d) => new Date(Date.UTC(y, m, d) - OFFSET_MS);

const pad2 = (n) => String(n).padStart(2, '0');

// "7 Nov" / "7 Nov 2026" for an instant, in IST
function formatIstDay(instant, withYear = false) {
  const p = istParts(instant);
  return `${p.d} ${MONTHS_SHORT[p.m]}${withYear ? ` ${p.y}` : ''}`;
}

// ISO 8601 week key ("2026-W41") for the IST calendar date y-m-d (any day of that week)
function isoWeekKey(y, m, d) {
  const date = new Date(Date.UTC(y, m, d));
  const dayNum = (date.getUTCDay() + 6) % 7;           // Monday = 0
  date.setUTCDate(date.getUTCDate() - dayNum + 3);      // the Thursday of this week decides the ISO year
  const isoYear = date.getUTCFullYear();
  const jan1 = Date.UTC(isoYear, 0, 1);
  const week = Math.floor((date.getTime() - jan1) / DAY_MS / 7) + 1;
  return `${isoYear}-W${pad2(week)}`;
}

function getPeriod(frequency, instant) {
  const p = istParts(instant);

  if (frequency === 'weekly') {
    const sinceMonday = (p.dow + 6) % 7;
    const start = fromIst(p.y, p.m, p.d - sinceMonday);
    const end = fromIst(p.y, p.m, p.d - sinceMonday + 7);
    const s = istParts(start);
    return { start, end, key: isoWeekKey(s.y, s.m, s.d), label: `Week of ${s.d} ${MONTHS_SHORT[s.m]} ${s.y}` };
  }

  if (frequency === 'monthly') {
    return {
      start: fromIst(p.y, p.m, 1),
      end: fromIst(p.y, p.m + 1, 1),
      key: `${p.y}-${pad2(p.m + 1)}`,
      label: `${MONTHS[p.m]} ${p.y}`
    };
  }

  if (frequency === 'quarterly') {
    const fyStartIdx = FY_START_MONTH - 1;
    const monthsIntoFy = (p.m - fyStartIdx + 12) % 12;
    const quarter = Math.floor(monthsIntoFy / 3) + 1;
    const qStartMonth = p.m - (monthsIntoFy % 3);
    const fyYear = p.m >= fyStartIdx ? p.y : p.y - 1; // calendar year the FY starts in
    return {
      start: fromIst(p.y, qStartMonth, 1),
      end: fromIst(p.y, qStartMonth + 3, 1),
      key: `FY${fyYear + 1}-Q${quarter}`,
      label: `Q${quarter} FY ${fyYear}-${String(fyYear + 1).slice(2)}`
    };
  }

  throw new Error(`Unknown frequency: ${frequency}`);
}

// The period `n` periods away from the one containing `instant` (n may be negative)
function shiftPeriod(frequency, instant, n) {
  const cur = getPeriod(frequency, instant);
  if (frequency === 'weekly') return getPeriod(frequency, new Date(cur.start.getTime() + n * 7 * DAY_MS + 12 * 60 * MINUTE_MS));
  const s = istParts(cur.start);
  const months = frequency === 'monthly' ? n : n * 3;
  return getPeriod(frequency, fromIst(s.y, s.m + months, 15));
}

// `count` periods ending with (and including) the one that contains `instant`, newest first
function listPeriods(frequency, instant, count) {
  const out = [];
  for (let i = 0; i < count; i++) out.push(shiftPeriod(frequency, instant, -i));
  return out;
}

// How much of [effectiveStart, end) has elapsed at `now`, clamped to 0..1
function elapsedFraction(effectiveStart, end, now) {
  const a = new Date(effectiveStart).getTime();
  const b = new Date(end).getTime();
  if (b <= a) return 1;
  return Math.min(1, Math.max(0, (new Date(now).getTime() - a) / (b - a)));
}

module.exports = {
  IST_OFFSET_MINUTES, FY_START_MONTH, FREQUENCIES,
  getPeriod, shiftPeriod, listPeriods, elapsedFraction, formatIstDay
};

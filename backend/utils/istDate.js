// Date-only helpers in India Standard Time. The server runs in UTC, so never use server-local time for these.
// A "date key" is a 'YYYY-MM-DD' string meaning the calendar date in IST; keys compare correctly as strings.
const IST_OFFSET_MINUTES = 330;
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

const isDateKey = (v) => typeof v === 'string' && KEY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

// Today's (or any instant's) calendar date in IST.
const todayKey = (now = new Date()) => fmt.format(now);

const addDays = (key, n) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// Whole days from key `a` to key `b` (positive when b is later).
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);

// UTC bounds of an IST day: [start, end) as Dates.
const istDayRange = (key) => {
  const start = new Date(new Date(`${key}T00:00:00Z`).getTime() - IST_OFFSET_MINUTES * 60000);
  return { start, end: new Date(start.getTime() + 86400000) };
};

const isPastKey = (key, now = new Date()) => key < todayKey(now);
const isFutureKey = (key, now = new Date()) => key > todayKey(now);

// Minutes since midnight IST for an instant (for "not before 09:00 IST" style checks).
const istMinutesOfDay = (now = new Date()) => {
  const t = new Date(now.getTime() + IST_OFFSET_MINUTES * 60000);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
};

// 'YYYY-MM' of a date key, and the weekday (0 = Sunday) of a date key.
const monthKeyOf = (key) => key.slice(0, 7);
const weekdayOf = (key) => new Date(`${key}T00:00:00Z`).getUTCDay();

// Leave dates are stored as the IST calendar date at 00:00:00Z (the same instant the date-only inputs have always produced).
const keyToStoredDate = (key) => new Date(`${key}T00:00:00Z`);
const storedDateToKey = (date) => new Date(date).toISOString().slice(0, 10);

module.exports = { monthKeyOf, weekdayOf, keyToStoredDate, storedDateToKey, DATE_KEY_RE: KEY_RE, isDateKey, todayKey, addDays, daysBetween, istDayRange, isPastKey, isFutureKey, istMinutesOfDay };

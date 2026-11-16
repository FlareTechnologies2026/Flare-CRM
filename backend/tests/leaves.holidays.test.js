// The company holiday calendar and holiday-aware day counting: the 12 holidays of FT-HR-HC-01 v1.0, dataset validation, the
// single working-day rule (Sundays and holidays off, Saturdays working), preview / submit / approve agreeing, stored days never
// recomputed, and the read-only holidays route. In-memory MongoDB; "now" is injected. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./leavesHttp');

const Leave = require('../models/Leave');
const leaves = require('../services/leaves');
const holidays = require('../services/holidays');
const leaveBank = require('../services/leaveBank');
const { isWorkingDay, workingDaySplit } = require('../utils/leaveDays');
const { weekdayOf, addDays, daysBetween } = require('../utils/istDate');
const { personWork } = require('../services/analytics/work');

let app;
let ann;
let boss;
const at = (key) => new Date(`${key}T06:00:00Z`);
const NOW = at('2026-11-02');
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

before(async () => { app = await H.start(); H.mockMail(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.settle();
  await H.reset();
  ann = await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE });
  boss = await H.mkUser('boss@x.com', { role: 'superadmin' });
});

const EXPECTED = [
  ['2026-11-10', 'Tuesday', 'Balipadyami (Deepavali)', 'Festival'], ['2026-12-25', 'Friday', 'Christmas', 'Festival'],
  ['2027-01-26', 'Tuesday', 'Republic Day', 'National'], ['2027-04-07', 'Wednesday', 'Ugadi', 'Festival'],
  ['2027-05-01', 'Saturday', 'May Day', 'State'], ['2027-08-15', 'Sunday', 'Independence Day', 'National'],
  ['2027-09-04', 'Saturday', 'Ganesh Chaturthi', 'Festival'], ['2027-10-02', 'Saturday', 'Gandhi Jayanti', 'National'],
  ['2027-10-09', 'Saturday', 'Vijayadashami', 'Festival'], ['2027-10-28', 'Thursday', 'Naraka Chaturdashi (Deepavali)', 'Festival'],
  ['2027-11-01', 'Monday', 'Kannada Rajyotsava', 'State'], ['2027-12-25', 'Saturday', 'Christmas', 'Festival']
];

// ---- the dataset ------------------------------------------------------------------------------------------------

test('all 12 holidays load with the right date, weekday, name and type, and the calendar says what it is', () => {
  const list = holidays.getHolidays();
  assert.equal(list.length, 12);
  assert.deepEqual(list.map((h) => [h.date, WEEKDAY[weekdayOf(h.date)], h.name, h.type]), EXPECTED);
  assert.equal(holidays.calendarVersion, 'FT-HR-HC-01 v1.0');
  assert.deepEqual(holidays.coverage, { from: '2026-11-10', to: '2027-12-31' });
  assert.equal(holidays.getHolidays(2026).length, 2);
  assert.equal(holidays.getHolidays(2027).length, 10);
  assert.match(list.find((h) => h.date === '2027-08-15').note, /no substitute/i);
});

test('the dataset is validated: duplicates, bad dates, missing names, unknown types and out-of-coverage dates all fail', () => {
  const base = () => ({ calendarVersion: 'x', coverage: { from: '2026-11-10', to: '2027-12-31' }, holidays: [{ date: '2027-01-26', name: 'Republic Day', type: 'National' }] });
  assert.doesNotThrow(() => holidays.createCalendar(base()));
  const bad = (mutate, pattern) => { const d = base(); mutate(d); assert.throws(() => holidays.createCalendar(d), pattern); };
  bad((d) => d.holidays.push({ date: '2027-01-26', name: 'Again', type: 'State' }), /duplicate date 2027-01-26/);
  bad((d) => { d.holidays[0].date = '2027-02-30'; }, /invalid date/);
  bad((d) => { d.holidays[0].name = ' '; }, /no name/);
  bad((d) => { d.holidays[0].type = 'Party'; }, /unknown type/);
  bad((d) => { d.holidays[0].date = '2026-11-08'; }, /outside the coverage/);
  bad((d) => { delete d.calendarVersion; }, /calendarVersion/);
});

test('dates before 10 Nov 2026 are not holidays, and the floating holiday options are not marked', () => {
  for (const key of ['2026-11-08', '2026-11-09', '2027-01-15', '2027-03-10', '2027-03-22', '2027-03-26', '2027-09-12']) assert.equal(holidays.isHoliday(key), false, key);
  assert.equal(holidays.isHoliday('2026-11-10'), true);
});

// ---- day counting -----------------------------------------------------------------------------------------------

test('the working-day rule: Sundays off, Saturdays working, holidays off, a Sunday holiday excluded once', () => {
  assert.equal(isWorkingDay('2027-05-03'), true); // an ordinary Monday
  assert.equal(isWorkingDay('2027-05-02'), false); // Sunday
  assert.equal(isWorkingDay('2027-05-01'), false); // Saturday holiday (May Day)
  assert.equal(isWorkingDay('2027-05-08'), true); // an ordinary Saturday
  assert.equal(workingDaySplit('2027-08-14', '2027-08-16').days, 2); // Sat, Sun (Independence Day), Mon: the Sunday counts once
  assert.equal(workingDaySplit('2027-04-30', '2027-05-03').days, 2); // Fri, Sat holiday, Sun, Mon
});

test('a holiday inside a range is excluded: Friday to Tuesday around Kannada Rajyotsava (Monday 1 Nov 2027)', () => {
  const r = workingDaySplit('2027-10-29', '2027-11-02'); // Fri, Sat, Sun, Mon (holiday), Tue
  assert.equal(r.days, 3);
  assert.deepEqual(r.monthDays, [{ month: '2027-10', days: 2 }, { month: '2027-11', days: 1 }]);
});

test('cross-month and cross-year ranges split per month with holidays out; leap years work', () => {
  const r = workingDaySplit('2026-12-24', '2027-01-02'); // Christmas (Fri 25 Dec) is out; Sundays 27 Dec off
  assert.deepEqual(r.monthDays, [{ month: '2026-12', days: 6 }, { month: '2027-01', days: 2 }]);
  const leap = workingDaySplit('2028-02-28', '2028-03-01');
  const expected = [0, 1, 2].filter((i) => weekdayOf(addDays('2028-02-28', i)) !== 0).length;
  assert.equal(leap.days, expected);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2); // 29 Feb exists
  assert.deepEqual(leap.monthDays.map((m) => m.month), ['2028-02', '2028-03']);
});

test('a range of only holidays gives NO_WORKING_DAY, and the message mentions holidays', () => {
  const r = leaves.checkRange({ leaveType: 'monthly_paid', startKey: '2026-12-25', endKey: '2026-12-25', now: NOW });
  assert.equal(r.errors[0].code, 'NO_WORKING_DAY');
  assert.match(r.errors[0].message, /company holidays/);
});

test('preview, submit and approve all agree on the day count, and stored days do not change afterwards', async () => {
  const startKey = '2026-11-09'; // Monday; Tuesday 10 Nov is Balipadyami
  const endKey = '2026-11-10';
  const p = await leaves.preview({ user: ann, leaveType: 'monthly_paid', startKey, endKey, now: NOW });
  assert.equal(p.days, 1);
  assert.equal(p.ok, true);
  const made = await leaves.createLeave({ user: ann, leaveType: 'monthly_paid', startKey, endKey, reason: 'Family event', now: NOW });
  assert.equal(made.days, 1);
  assert.deepEqual(made.monthDays.map((m) => [m.month, m.days]), [['2026-11', 1]]);
  const approved = await leaves.decide({ id: made._id, actor: boss, status: 'Approved', comment: 'ok', now: NOW });
  assert.equal(approved.days, 1);
});

test('existing leave is never recomputed: a stored 3-day leave over a holiday still reads 3 through the API and the analytics', async () => {
  await H.legacyLeave(ann, '2026-11-09', '2026-11-11', { days: 3, status: 'Approved' }); // would be 2 today
  const list = await leaves.listLeaves({ viewer: ann, query: { page: 1, limit: 20 }, now: NOW });
  assert.equal(list.data[0].days, 3);
  assert.deepEqual(leaveBank.rowMonthDays(await Leave.findOne({ user: ann._id }).lean()), [{ month: '2026-11', days: 3 }]);
  const work = await personWork(ann._id, { start: at('2026-11-01'), end: at('2026-12-01') }, NOW);
  assert.deepEqual(work.leave.map((l) => l.days), [3]);
});

test('a range past the calendar returns a warning, not an error', async () => {
  const p = await leaves.preview({ user: ann, leaveType: 'longer', startKey: '2027-12-30', endKey: '2028-01-04', now: at('2027-12-01') });
  assert.equal(p.ok, true);
  assert.equal(p.warnings[0].code, 'BEYOND_HOLIDAY_CALENDAR');
  assert.match(p.warnings[0].message, /31 Dec 2027/);
  const inside = await leaves.preview({ user: ann, leaveType: 'longer', startKey: '2027-12-01', endKey: '2027-12-03', now: at('2027-12-01') });
  assert.deepEqual(inside.warnings, []);
});

test('the month-end document rule follows the same working days: a holiday in the 25th-5th window does not trigger it', () => {
  assert.equal(leaveBank.documentationFor({ leaveType: 'longer', startKey: '2026-12-25', endKey: '2026-12-25', reasonCategory: 'emergency' }).inWindow, false); // Christmas
  const sat = leaveBank.documentationFor({ leaveType: 'longer', startKey: '2026-12-26', endKey: '2026-12-26', reasonCategory: 'emergency' });
  assert.equal(sat.inWindow, true);
  assert.equal(sat.required, true);
  assert.equal(leaveBank.documentationFor({ leaveType: 'longer', startKey: '2026-12-27', endKey: '2026-12-27', reasonCategory: 'emergency' }).inWindow, false); // Sunday
});

// ---- the route --------------------------------------------------------------------------------------------------

test('GET /leaves/holidays needs a login and leaves.view, validates the year, and returns entries with the coverage', async () => {
  assert.equal((await app.api('GET', '/leaves/holidays')).status, 401);
  const nobody = await H.mkUser('nobody@x.com', { permissions: [] });
  assert.equal((await app.api('GET', '/leaves/holidays', nobody)).status, 403);
  assert.equal((await app.api('GET', '/leaves/holidays?year=abcd', ann)).status, 400);
  assert.equal((await app.api('GET', '/leaves/holidays?year=1800', ann)).status, 400);
  const all = await app.api('GET', '/leaves/holidays', ann);
  assert.equal(all.status, 200);
  assert.equal(all.body.data.holidays.length, 12);
  assert.deepEqual(all.body.data.coverage, { from: '2026-11-10', to: '2027-12-31' });
  assert.equal(all.body.data.calendarVersion, 'FT-HR-HC-01 v1.0');
  const y = await app.api('GET', '/leaves/holidays?year=2027', ann);
  assert.equal(y.body.data.holidays.length, 10);
  assert.equal((await app.api('GET', '/leaves/holidays?year=2030', ann)).body.data.holidays.length, 0);
});

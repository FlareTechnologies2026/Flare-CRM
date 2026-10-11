// KPI reporting periods: IST boundaries, Monday weeks, Indian financial-year quarters, half-open intervals.
// Pure (no database). Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getPeriod, shiftPeriod, listPeriods, elapsedFraction, formatIstDay } = require('../services/kpi/periods');

const iso = (d) => d.toISOString();

test('monthly: 31 Oct 23:59:59 IST is October, 1 Nov 00:00 IST is November (UTC 18:29:59Z / 18:30:00Z)', () => {
  const lastSecond = getPeriod('monthly', new Date('2026-10-31T23:59:59+05:30'));
  assert.equal(lastSecond.label, 'October 2026');
  assert.equal(lastSecond.key, '2026-10');
  const firstSecond = getPeriod('monthly', new Date('2026-11-01T00:00:00+05:30'));
  assert.equal(firstSecond.label, 'November 2026');
  // the same boundary read from the UTC side
  assert.equal(getPeriod('monthly', new Date('2026-10-31T18:29:59Z')).label, 'October 2026');
  assert.equal(getPeriod('monthly', new Date('2026-10-31T18:30:00Z')).label, 'November 2026');
  // start/end are real UTC instants of IST midnight, and the interval is half-open
  assert.equal(iso(lastSecond.start), '2026-09-30T18:30:00.000Z');
  assert.equal(iso(lastSecond.end), '2026-10-31T18:30:00.000Z');
  assert.equal(iso(firstSecond.start), iso(lastSecond.end));
});

test('weekly: weeks start on Monday 00:00 IST, including a Sunday 23:00 IST instant', () => {
  const sundayLate = getPeriod('weekly', new Date('2026-10-11T23:00:00+05:30')); // a Sunday
  assert.equal(sundayLate.label, 'Week of 5 Oct 2026');
  assert.equal(sundayLate.key, '2026-W41');
  assert.equal(iso(sundayLate.start), '2026-10-04T18:30:00.000Z'); // Monday 5 Oct 00:00 IST
  const monday = getPeriod('weekly', new Date('2026-10-12T00:00:00+05:30'));
  assert.equal(monday.label, 'Week of 12 Oct 2026');
  assert.equal(iso(monday.start), iso(sundayLate.end));
  // a UTC Sunday evening that is already Monday in India
  assert.equal(getPeriod('weekly', new Date('2026-10-11T18:30:00Z')).label, 'Week of 12 Oct 2026');
  // ISO week numbering around a year boundary
  assert.equal(getPeriod('weekly', new Date('2027-01-01T12:00:00+05:30')).key, '2026-W53');
  assert.equal(getPeriod('weekly', new Date('2027-01-04T12:00:00+05:30')).key, '2027-W01');
});

test('quarterly: Indian financial-year quarters (Apr-Jun, Jul-Sep, Oct-Dec, Jan-Mar)', () => {
  const q4 = getPeriod('quarterly', new Date('2027-01-15T12:00:00+05:30'));
  assert.equal(q4.label, 'Q4 FY 2026-27');
  assert.equal(q4.key, 'FY2027-Q4');
  assert.equal(iso(q4.start), '2026-12-31T18:30:00.000Z'); // 1 Jan 00:00 IST
  assert.equal(iso(q4.end), '2027-03-31T18:30:00.000Z');   // 1 Apr 00:00 IST
  assert.equal(getPeriod('quarterly', new Date('2027-04-01T00:00:00+05:30')).label, 'Q1 FY 2027-28');
  assert.equal(getPeriod('quarterly', new Date('2027-03-31T23:59:59+05:30')).label, 'Q4 FY 2026-27');
  assert.equal(getPeriod('quarterly', new Date('2026-10-12T00:00:00+05:30')).label, 'Q3 FY 2026-27');
  assert.equal(getPeriod('quarterly', new Date('2026-07-01T00:00:00+05:30')).label, 'Q2 FY 2026-27');
  assert.equal(getPeriod('quarterly', new Date('2026-06-30T23:59:59+05:30')).label, 'Q1 FY 2026-27');
});

test('shiftPeriod / listPeriods walk back and forward across months, quarters and years', () => {
  assert.equal(shiftPeriod('monthly', new Date('2026-01-10T12:00:00+05:30'), -1).label, 'December 2025');
  assert.equal(shiftPeriod('monthly', new Date('2026-12-10T12:00:00+05:30'), 1).label, 'January 2027');
  assert.equal(shiftPeriod('monthly', new Date('2026-10-31T12:00:00+05:30'), 1).label, 'November 2026');
  assert.equal(shiftPeriod('quarterly', new Date('2026-10-12T12:00:00+05:30'), -1).label, 'Q2 FY 2026-27');
  assert.equal(shiftPeriod('quarterly', new Date('2026-05-12T12:00:00+05:30'), -1).label, 'Q4 FY 2025-26');
  assert.equal(shiftPeriod('weekly', new Date('2026-10-12T12:00:00+05:30'), -2).label, 'Week of 28 Sep 2026');
  assert.deepEqual(listPeriods('monthly', new Date('2026-02-10T12:00:00+05:30'), 3).map((p) => p.key), ['2026-02', '2026-01', '2025-12']);
  assert.deepEqual(listPeriods('quarterly', new Date('2026-10-12T12:00:00+05:30'), 2).map((p) => p.key), ['FY2027-Q3', 'FY2027-Q2']);
  // consecutive periods tile with no gap or overlap
  const [a, b] = listPeriods('weekly', new Date('2026-10-12T12:00:00+05:30'), 2);
  assert.equal(iso(b.end), iso(a.start));
});

test('elapsedFraction is clamped to 0..1 and handles a degenerate window', () => {
  const start = new Date('2026-10-01T00:00:00+05:30');
  const end = new Date('2026-11-01T00:00:00+05:30');
  assert.equal(elapsedFraction(start, end, new Date('2026-09-01T00:00:00+05:30')), 0);
  assert.equal(elapsedFraction(start, end, new Date('2026-12-01T00:00:00+05:30')), 1);
  assert.ok(Math.abs(elapsedFraction(start, end, new Date('2026-10-16T12:00:00+05:30')) - 0.5) < 1e-9);
  assert.equal(elapsedFraction(end, start, start), 1);
});

test('formatIstDay reads the IST calendar day and an unknown frequency is refused', () => {
  assert.equal(formatIstDay(new Date('2026-11-06T20:00:00Z')), '7 Nov'); // already the 7th in India
  assert.equal(formatIstDay(new Date('2026-11-06T20:00:00Z'), true), '7 Nov 2026');
  assert.throws(() => getPeriod('daily', new Date()), /Unknown frequency/);
});

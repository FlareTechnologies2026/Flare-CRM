// Expense periods in IST (1st-15th and 16th-end): which period is due on a run date, month lengths, leap years, the year
// boundary and the IST/UTC edges. Pure functions, no database. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { financePeriodDueOn, periodContaining, lastCompletedPeriod, currentPeriod } = require('../utils/expensePeriods');
const { todayKey } = require('../utils/istDate');

const due = (key) => { const p = financePeriodDueOn(key); return p && [p.startKey, p.endKey]; };

test('on the 1st the report covers the 16th to the end of the previous month', () => {
  assert.deepEqual(due('2026-11-01'), ['2026-10-16', '2026-10-31']); // 31 days
  assert.deepEqual(due('2026-05-01'), ['2026-04-16', '2026-04-30']); // 30 days
  assert.deepEqual(due('2026-03-01'), ['2026-02-16', '2026-02-28']); // non-leap February
  assert.deepEqual(due('2028-03-01'), ['2028-02-16', '2028-02-29']); // leap February
  assert.deepEqual(due('2027-01-01'), ['2026-12-16', '2026-12-31']); // year boundary
});

test('on the 16th the report covers the 1st to the 15th of the current month', () => {
  assert.deepEqual(due('2026-10-16'), ['2026-10-01', '2026-10-15']);
  assert.deepEqual(due('2026-02-16'), ['2026-02-01', '2026-02-15']);
});

test('on any other day nothing is due', () => {
  ['2026-10-02', '2026-10-15', '2026-10-17', '2026-10-31'].forEach((k) => assert.equal(financePeriodDueOn(k), null));
});

test('bounds are IST day boundaries expressed in UTC, as [start, end)', () => {
  const p = financePeriodDueOn('2026-11-01');
  assert.equal(p.start.toISOString(), '2026-10-15T18:30:00.000Z'); // 16 Oct 00:00 IST
  assert.equal(p.end.toISOString(), '2026-10-31T18:30:00.000Z'); // 1 Nov 00:00 IST, exclusive
  assert.equal(p.key, '2026-10-16_2026-10-31');
});

test('the run date is read in IST, not UTC', () => {
  // 23:59 UTC on 31 Oct is already 05:29 IST on 1 Nov; 18:29 UTC on 15 Oct is still 15 Oct in IST
  assert.equal(todayKey(new Date('2026-10-31T23:59:00Z')), '2026-11-01');
  assert.deepEqual(due(todayKey(new Date('2026-10-31T23:59:00Z'))), ['2026-10-16', '2026-10-31']);
  assert.equal(due(todayKey(new Date('2026-10-15T18:29:00Z'))), null);
  assert.deepEqual(due(todayKey(new Date('2026-10-15T18:30:00Z'))), ['2026-10-01', '2026-10-15']); // 00:00 IST on the 16th
});

test('periodContaining and lastCompletedPeriod', () => {
  assert.deepEqual([periodContaining('2026-10-15').startKey, periodContaining('2026-10-15').endKey], ['2026-10-01', '2026-10-15']);
  assert.deepEqual([periodContaining('2026-10-16').startKey, periodContaining('2026-10-16').endKey], ['2026-10-16', '2026-10-31']);
  assert.deepEqual([lastCompletedPeriod('2026-10-20').startKey, lastCompletedPeriod('2026-10-20').endKey], ['2026-10-01', '2026-10-15']);
  assert.deepEqual([lastCompletedPeriod('2026-10-05').startKey, lastCompletedPeriod('2026-10-05').endKey], ['2026-09-16', '2026-09-30']);
  assert.equal(currentPeriod(new Date('2026-10-15T18:30:00Z')).startKey, '2026-10-16');
});

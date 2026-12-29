// The monthly report and its CSV, the unverified punches, and the clean-up of old locations (off by default). In-memory
// MongoDB. Run with: npm test
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./attendanceHttp');

const { AttendanceDay, AuditLog, User } = H;
const service = require('../services/attendance');
const reports = require('../services/attendanceReports');
const requests = require('../services/attendanceRequests');
const retention = require('../services/attendanceRetention');
const { todayKey, addDays } = require('../utils/istDate');

const MANAGER = ['attendance.view', 'attendance.manage'];
const CRON_SECRET = 'test-only-cron-secret';
let app;
let u;
before(async () => { app = await H.start(); });
after(async () => { await app.stop(); });
afterEach(() => mock.timers.reset());
beforeEach(async () => {
  await H.reset();
  delete process.env.ATTENDANCE_LOCATION_CLEANUP;
  process.env.CRON_SECRET = CRON_SECRET;
  await H.setPolicyRow({ startDate: '2027-02-01' });
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE }),
    bob: await H.mkUser('bob@x.com', { permissions: H.EMPLOYEE }),
    manager: await H.mkUser('manager@x.com', { permissions: MANAGER })
  };
});
afterEach(() => { delete process.env.ATTENDANCE_LOCATION_CLEANUP; delete process.env.CRON_SECRET; });

const NOW = new Date('2027-02-13T12:00:00+05:30'); // a Saturday
const ist = (date, time) => new Date(`${date}T${time}+05:30`);
const at = (meters) => ({ ...H.north(meters), accuracy: 20 });
const work = async (user, date, inTime, outTime, inAt = at(10), outAt = at(10)) => {
  await service.checkIn({ user, location: inAt, now: ist(date, inTime) });
  if (outTime) await service.checkOut({ user, location: outAt, now: ist(date, outTime) });
};
const wfhDay = async (user, date) => requests.declareWfh({ actor: u.boss, date, scope: 'users', users: [String(user._id)], reason: 'Office is closed', now: ist(date, '00:01:00') });
const report = (over = {}) => reports.getReport({ month: '2027-02', now: NOW, ...over });
const rowOf = (r, user) => r.people.find((p) => String(p.user._id) === String(user._id));

// Ann's February: one of everything
async function annsMonth() {
  await work(u.ann, '2027-02-01', '09:29:00', '18:29:00');
  await work(u.ann, '2027-02-02', '10:00:00', '18:29:00'); // late
  await work(u.ann, '2027-02-03', '09:30:00', '17:00:00'); // left early
  await work(u.ann, '2027-02-04', '09:30:00', null); // missed check-out
  await work(u.ann, '2027-02-05', '09:29:00', '18:29:00', at(2000)); // unverified
  await H.addLeave(u.ann, '2027-02-06', '2027-02-06');
  await H.oldRecord(u.ann, '2027-02-07', '10:00:00', '12:00:00'); // a Sunday: not counted
  await wfhDay(u.ann, '2027-02-08');
  await work(u.ann, '2027-02-08', '09:29:00', '18:29:00', at(9000));
  // 9 to 12 February: absent
}

// ---- the report -------------------------------------------------------------------------------------------------

test('the report counts every kind of day, and agrees with the person\'s own month', async () => {
  await annsMonth();
  const r = await report();
  const { totals } = rowOf(r, u.ann);
  assert.deepEqual(totals, {
    present: 6, wfh: 1, late: 1, leftEarly: 1, autoCheckedOut: 1, unverified: 1, absent: 4, onLeave: 1,
    minutes: 540 + 509 + 450 + 540 + 540 + 540, extraMinutes: 0
  });
  assert.deepEqual((await service.getMonth({ user: u.ann, month: '2027-02', now: NOW })).totals, totals);
  assert.equal(rowOf(r, u.bob).totals.absent, 11); // ten working days before today, plus nothing for today yet
});

test('one person\'s report also has their days, without coordinates', async () => {
  await annsMonth();
  const r = await report({ user: String(u.ann._id) });
  assert.deepEqual([r.people.length, r.people[0].days.length], [1, 28]);
  const d = r.people[0].days.find((x) => x.date === '2027-02-05');
  assert.deepEqual([d.status, d.tags, d.checkIn.distanceMeters], ['present', ['unverified'], 2000]);
  assert.doesNotMatch(JSON.stringify(r), /"lat"|"lng"|"accuracy"|@x\.com/);
  assert.equal((await report()).people[0].days, undefined);
  await assert.rejects(report({ user: String(u.manager._id) }), { statusCode: 404 });
});

test('who is listed: people who can check in, and anyone who did; nobody is absent after they left', async () => {
  await work(u.bob, '2027-02-02', '09:29:00', '18:29:00');
  await work(u.boss, '2027-02-03', '09:29:00', '18:29:00');
  const left = await H.mkUser('left@x.com', { permissions: H.EMPLOYEE });
  await User.updateMany({ _id: { $in: [u.bob._id, left._id] } }, { $set: { isActive: false } });
  const r = await report();
  assert.deepEqual(r.people.map((p) => String(p.user._id)).sort(), [u.ann, u.bob, u.boss].map((x) => String(x._id)).sort());
  assert.deepEqual([rowOf(r, u.bob).totals.present, rowOf(r, u.bob).totals.absent, rowOf(r, u.bob).user.isActive], [1, 1, false]); // absent on the 1st only
  assert.equal((await report({ user: String(u.bob._id) })).people[0].days.length, 2);
  // In a month without a record they are not listed at all
  assert.equal(rowOf(await report({ month: '2027-03', now: ist('2027-03-20', '12:00:00') }), u.bob), undefined);
});

test('the CSV has a row per person, decimal hours, and no formulas, coordinates or emails', async () => {
  await annsMonth();
  await User.updateOne({ _id: u.ann._id }, { $set: { firstName: '=SUM(A1)', lastName: 'Say "hi", Ann' } });
  const csv = reports.reportCsv(await report());
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines[0], '"Month","Person","Active","Work mode","Days present","Of which WFH","Late","Left early","Auto check-outs","Absent","On leave","Unverified days","Hours worked","Extra time (not counted)"');
  assert.ok(lines.includes('"2027-02","\'=SUM(A1) Say ""hi"", Ann","Yes","Office","6","1","1","1","1","4","1","1","51.98","0.00"'), csv);
  assert.equal(lines.length, 3);
  assert.doesNotMatch(csv, /12\.97|77\.59|@x\.com/);
});

test('exporting needs reports.export as well, and is audited without names', async () => {
  const get = (who) => app.api('GET', '/attendance/report.csv?month=2027-02', who);
  assert.equal((await get(u.manager)).status, 403);
  const exporter = await H.mkUser('exporter@x.com', { permissions: [...MANAGER, 'reports.export'] });
  assert.equal((await get(await H.mkUser('outsider@x.com', { permissions: ['attendance.view', 'reports.export'] }))).status, 403);
  const r = await get(exporter);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.headers.get('content-disposition'), /attendance-2027-02\.csv/);
  const log = await AuditLog.find({ action: 'export' }).lean();
  assert.deepEqual(log.map((l) => [l.entity, l.description]), [['attendance', 'Exported the attendance report for 2027-02 (2 people)']]);
});

test('while the feature is off there is no report, no export and no list of flags', async () => {
  await H.AttendancePolicy.updateOne({ _id: 'default' }, { $unset: { startDate: 1 } });
  assert.deepEqual((await app.api('GET', '/attendance/report', u.boss)).body.data, { enabled: false });
  assert.deepEqual((await app.api('GET', '/attendance/flags', u.boss)).body.data, { enabled: false });
  const csv = await app.api('GET', '/attendance/report.csv', u.boss);
  assert.deepEqual([csv.status, csv.body.code], [403, 'ATTENDANCE_OFF']);
});

test('bad months, people and ranges are refused', async () => {
  for (const url of ['report?month=2027-13', 'report?user=nonsense', 'report.csv?month=feb', 'flags?from=2027-02-30&to=2027-03-01', 'flags?from=2027-02-02&to=2027-02-01',
    'flags?from=2027-01-01&to=2027-06-01', 'flags?from=2027-02-01', 'flags?page=0']) {
    assert.equal((await app.api('GET', `/attendance/${url}`, u.boss)).status, 400, url);
  }
  assert.equal((await app.api('GET', '/attendance/flags?from=2027-02-01&to=2027-02-28', u.manager)).status, 200);
});

// ---- a range of dates -------------------------------------------------------------------------------------------

const range = (from, to, over = {}) => reports.getReport({ from, to, now: NOW, ...over });

test('a range counts exactly its days, both ends included, across a month end', async () => {
  await work(u.ann, '2027-02-27', '09:29:00', '18:29:00'); // a Saturday
  await work(u.ann, '2027-03-01', '09:30:00', null); // no check-out
  await work(u.ann, '2027-03-02', '09:29:00', '18:29:00'); // outside
  const later = ist('2027-03-10', '12:00:00');
  const r = await range('2027-02-27', '2027-03-01', { now: later, user: String(u.ann._id) });
  assert.deepEqual([r.month, r.from, r.to, r.today], [null, '2027-02-27', '2027-03-01', '2027-03-10']);
  assert.deepEqual(r.people[0].days.map((d) => [d.date, d.status, d.autoCheckOut]),
    [['2027-02-27', 'wfh', false], ['2027-02-28', 'day_off', false], ['2027-03-01', 'present', true]]);
  assert.deepEqual([r.people[0].totals.present, r.people[0].totals.wfh, r.people[0].totals.minutes], [2, 1, 1080]);
  const month = await report({ now: later });
  assert.deepEqual([month.month, month.from, month.to], ['2027-02', '2027-02-01', '2027-02-28']);
  // The same dates as a range give the same totals as the month
  assert.deepEqual((await range('2027-02-01', '2027-02-28', { now: later })).people, month.people);
});

test('a range lists who was there in it, and counts someone who left up to their last check-in', async () => {
  await work(u.bob, '2027-02-02', '09:29:00', '18:29:00');
  await User.updateOne({ _id: u.bob._id }, { $set: { isActive: false } });
  const r = await range('2027-02-01', '2027-02-05');
  assert.deepEqual([rowOf(r, u.bob).totals.present, rowOf(r, u.bob).totals.absent], [1, 1]);
  assert.equal(rowOf(await range('2027-02-03', '2027-02-05'), u.bob), undefined);
  await assert.rejects(range('2027-02-03', '2027-02-05', { user: String(u.bob._id) }), { statusCode: 404 });
});

test('a range cannot end in the future', async () => {
  await assert.rejects(range('2027-02-01', '2027-02-14'), { statusCode: 400, errorCode: 'FUTURE_DATE' });
});

test('range input: both ends, in order, at most 366 days, never with a month', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2028-03-01T10:00:00+05:30') });
  const status = async (url) => (await app.api('GET', `/attendance/${url}`, u.boss)).status;
  for (const query of ['from=2027-02-01', 'to=2027-02-01', 'from=2027-02-02&to=2027-02-01', 'from=2027-02-30&to=2027-03-01',
    'from=2027-2-1&to=2027-02-02', 'from=2027-01-01&to=2028-01-02', 'from=9999-12-01&to=9999-12-31', 'from=&to=',
    'month=2027-02&from=2027-02-01&to=2027-02-02', 'month=2027-02&from=2027-02-01', 'month=2027-02&to=2027-02-01']) {
    assert.equal(await status(`report?${query}`), 400, `report?${query}`);
    assert.equal(await status(`report.csv?${query}`), 400, `report.csv?${query}`);
  }
  // 366 days, and a single day
  assert.equal(await status('report?from=2027-01-01&to=2028-01-01'), 200);
  assert.equal(await status('report?from=2027-02-01&to=2027-02-01'), 200);
  const http = (await app.api('GET', `/attendance/report?from=2027-02-01&to=2027-02-05&user=${u.ann._id}`, u.manager)).body.data;
  assert.deepEqual([http.month, http.from, http.to, http.people.length, http.people[0].days.length], [null, '2027-02-01', '2027-02-05', 1, 5]);
  assert.equal((await app.api('GET', '/attendance/report?from=2027-02-01&to=2027-02-05', u.ann)).status, 403);
});

test('the CSV for a range has a Period column and the dates in its file name, and is audited', async () => {
  await annsMonth();
  const lines = reports.reportCsv(await range('2027-02-01', '2027-02-04')).trimEnd().split('\r\n');
  assert.match(lines[0], /^"Period","Person",/);
  assert.ok(lines.slice(1).every((l) => l.startsWith('"2027-02-01 to 2027-02-04",')), lines.join('\n'));
  assert.ok(lines.some((l) => l.endsWith('"33.98","0.00"')), lines.join('\n')); // 9 + 8:29 + 7.5 + 9 (no check-out)
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-02-13T12:00:00+05:30') });
  const exporter = await H.mkUser('exporter@x.com', { permissions: [...MANAGER, 'reports.export'] });
  const res = await app.api('GET', '/attendance/report.csv?from=2027-02-01&to=2027-02-04', exporter);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /filename="attendance-2027-02-01_2027-02-04\.csv"/);
  assert.match(res.text, /"Period"/);
  assert.equal((await app.api('GET', '/attendance/report.csv?from=2027-02-01&to=2027-02-04', u.manager)).status, 403);
  const [log] = await AuditLog.find({ action: 'export' }).lean();
  assert.match(log.description, /for 2027-02-01 to 2027-02-04 \(\d+ people\)/);
});

// ---- unverified punches -----------------------------------------------------------------------------------------

test('the flags list has each unverified punch with its reason and note, newest first, and leaves WFH days out', async () => {
  await work(u.ann, '2027-02-02', '09:29:00', '18:29:00', at(2000), null);
  await work(u.ann, '2027-02-03', '09:29:00', '18:29:00'); // fine
  await work(u.bob, '2027-02-04', '09:29:00', '18:29:00', { ...at(10), accuracy: 900 });
  await service.addNote({ user: u.bob, punch: 'checkIn', note: 'Basement meeting room', now: ist('2027-02-04', '19:00:00') });
  await service.checkIn({ user: u.bob, location: at(5000), now: ist('2027-02-05', '09:30:00') });
  await wfhDay(u.bob, '2027-02-05'); // allowed after they checked in
  const r = await reports.getFlags({ from: '2027-02-01', to: '2027-02-28', now: NOW });
  assert.deepEqual(r.flags.map((f) => [f.date, f.kind, f.punch.flags[0], f.punch.distanceMeters, f.punch.note]), [
    ['2027-02-04', 'checkIn', 'LOW_ACCURACY', 10, 'Basement meeting room'],
    ['2027-02-02', 'checkIn', 'OUTSIDE_GEOFENCE', 2000, undefined],
    ['2027-02-02', 'checkOut', 'NO_LOCATION', undefined, undefined]
  ]);
  assert.equal(String(r.flags[0].user._id), String(u.bob._id));
  assert.equal(r.pagination.total, 3);
  assert.doesNotMatch(JSON.stringify(r), /"lat"|"lng"|"accuracy"|@x\.com/);
  // The range is inclusive, and without one it is the last 30 days
  assert.equal((await reports.getFlags({ from: '2027-02-03', to: '2027-02-04' })).pagination.total, 1);
  assert.equal((await reports.getFlags({ now: ist('2027-03-05', '10:00:00') })).pagination.total, 1);
  assert.equal((await reports.getFlags({ now: ist('2027-03-04', '10:00:00') })).pagination.total, 3);
});

test('a correction takes the punch it replaces off the flags list', async () => {
  await work(u.ann, '2027-02-11', '10:30:00', '18:29:00', at(2000));
  const ask = await requests.createRequest({ user: u.ann, type: 'correction', date: '2027-02-11', checkInAt: '09:30', reason: 'Checked in late by mistake', now: NOW });
  assert.equal((await reports.getFlags({ now: NOW })).flags.length, 1);
  await requests.decide({ id: ask._id, actor: u.manager, status: 'Approved', now: NOW });
  assert.equal((await reports.getFlags({ now: NOW })).flags.length, 0);
});

// ---- old locations ----------------------------------------------------------------------------------------------

const LATER = ist('2027-05-04', '01:00:00'); // 90 days after 3 February
const tick = () => app.api('GET', '/cron/leaves', null, undefined, { authorization: `Bearer ${CRON_SECRET}` });

test('the clean-up is off by default: neither the function nor the cron endpoint changes anything', async () => {
  await work(u.ann, '2027-02-01', '09:29:00', '18:29:00');
  await AttendanceDay.updateMany({}, { $set: { date: '2025-01-01' } }); // old by the real clock too
  const before = await AttendanceDay.find().lean();
  assert.equal(await retention.countOldLocations({ now: LATER }), 1);
  for (const value of [undefined, 'false', '1', 'TRUE']) {
    if (value === undefined) delete process.env.ATTENDANCE_LOCATION_CLEANUP; else process.env.ATTENDANCE_LOCATION_CLEANUP = value;
    assert.deepEqual(await retention.clearOldLocations({ now: LATER }), { status: 'off' });
    const r = await tick();
    assert.deepEqual([r.status, 'attendanceLocations' in r.body], [200, false]);
  }
  assert.deepEqual(await AttendanceDay.find().lean(), before);
});

test('switched on, it clears only the coordinates of days older than the limit, and a second run does nothing', async () => {
  process.env.ATTENDANCE_LOCATION_CLEANUP = 'true';
  await work(u.ann, '2027-02-02', '09:29:00', '18:29:00', at(2000));
  await work(u.ann, '2027-02-03', '09:29:00', '18:29:00'); // exactly 90 days: kept
  await work(u.bob, '2027-02-02', '09:30:00', null); // no check-out
  const before = await AttendanceDay.find().sort({ _id: 1 }).lean();
  assert.deepEqual(await retention.clearOldLocations({ now: LATER }), { status: 'ran', cleared: 2 });
  const strip = ({ lat, lng, accuracy, ...rest }) => rest;
  const expected = before.map((d) => (d.date === '2027-02-03' ? d : { ...d, checkIn: strip(d.checkIn), ...(d.checkOut ? { checkOut: strip(d.checkOut) } : {}) }));
  assert.deepEqual(await AttendanceDay.find().sort({ _id: 1 }).lean(), expected);
  assert.deepEqual(await retention.clearOldLocations({ now: LATER }), { status: 'ran', cleared: 0 });
  // The limit comes from the policy
  await H.setPolicyRow({ locationRetentionDays: 89 });
  assert.deepEqual(await retention.clearOldLocations({ now: LATER }), { status: 'ran', cleared: 1 });
});

test('the cron endpoint still needs its secret; the superadmin alone sees the state of the clean-up', async () => {
  process.env.ATTENDANCE_LOCATION_CLEANUP = 'true';
  await service.checkIn({ user: u.ann, location: at(10), now: ist('2027-02-01', '09:30:00') });
  await AttendanceDay.updateMany({}, { $set: { date: addDays(todayKey(), -91) } });
  const policy = async (who) => (await app.api('GET', '/attendance/policy', who)).body.data.locationCleanup;
  assert.deepEqual([await policy(u.boss), await policy(u.manager)], [{ enabled: true, waiting: 1 }, undefined]);
  assert.equal((await app.api('GET', '/cron/leaves', null, undefined, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal(await retention.countOldLocations(), 1);
  assert.deepEqual((await tick()).body.attendanceLocations, { status: 'ran', cleared: 1 });
  assert.deepEqual(await policy(u.boss), { enabled: true, waiting: 0 });
});

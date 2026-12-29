// Attendance over HTTP and through the service: permissions on every route, the policy, check-in and check-out, the IST day
// boundary and what is (and is not) logged. In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./attendanceHttp');

const { AttendanceDay, AttendancePolicy, AuditLog, User } = H;
const service = require('../services/attendance');
const { todayKey, addDays, weekdayOf } = require('../utils/istDate');
const { PERMISSIONS } = require('../utils/permissions');
const ACCESS_LEVEL_DEFAULTS = require('../utils/accessLevelDefaults');
const { schemas } = require('../middleware/validate');

let app;
let u;
// On a Saturday everyone works from home, so tests that punch "today" on the real clock run as if two days later
beforeEach(() => { if (weekdayOf(todayKey()) === 6) mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 86400000 }); });
afterEach(() => mock.timers.reset());
before(async () => { app = await H.start(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.reset();
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE }),
    bob: await H.mkUser('bob@x.com', { permissions: H.EMPLOYEE }),
    rem: await H.mkUser('rem@x.com', { permissions: H.EMPLOYEE, workMode: 'remote' }),
    viewer: await H.mkUser('viewer@x.com', { permissions: H.VIEWER }),
    manager: await H.mkUser('manager@x.com', { permissions: [...H.EMPLOYEE, 'attendance.manage'] }),
    nobody: await H.mkUser('nobody@x.com', { permissions: [] }),
    bot: await H.mkUser('bot@x.com', { permissions: H.EMPLOYEE, isServiceAccount: true })
  };
});

const at = (meters, accuracy = 20) => ({ ...H.north(meters), accuracy });
const checkIn = (user, body = at(40), headers) => app.api('POST', '/attendance/check-in', user, body, headers);
const checkOut = (user, body = at(40), headers) => app.api('POST', '/attendance/check-out', user, body, headers);
const ist = (date, time) => new Date(`${date}T${time}+05:30`);
const rejectsWith = (promise, status, code) => assert.rejects(promise, (e) => { assert.deepEqual([e.statusCode, e.errorCode], [status, code]); return true; });

const ROUTES = [
  ['GET', '/attendance/today', 'attendance.view'],
  ['GET', '/attendance/me', 'attendance.view'],
  ['GET', '/attendance/live', 'attendance.view'], // live status: see attendance.presence.test.js
  ['PUT', '/attendance/status', 'attendance.mark'],
  ['GET', '/attendance/team', 'attendance.manage'],
  ['GET', '/attendance/report', 'attendance.manage'],
  ['GET', '/attendance/report.csv', 'attendance.manage'], // and reports.export: see attendance.reports.test.js
  ['GET', '/attendance/flags', 'attendance.manage'],
  ['POST', '/attendance/check-in', 'attendance.mark'],
  ['POST', '/attendance/check-out', 'attendance.mark'],
  ['POST', '/attendance/note', 'attendance.mark'],
  ['GET', '/attendance/requests', 'attendance.view'],
  ['POST', '/attendance/requests', 'attendance.mark'],
  ['PATCH', '/attendance/requests/:id/status', 'attendance.manage'],
  ['POST', '/attendance/requests/:id/cancel', 'attendance.mark'],
  ['GET', '/attendance/wfh-days', 'attendance.view'],
  ['POST', '/attendance/wfh-days', 'superadmin'],
  ['DELETE', '/attendance/wfh-days/:id', 'superadmin'],
  ['GET', '/attendance/policy', 'attendance.view'],
  ['PUT', '/attendance/policy', 'superadmin'],
  ['POST', '/attendance/policy/test', 'superadmin']
];

// ---- permissions ------------------------------------------------------------------------------------------------

test('the permissions are in every list, with the agreed defaults', () => {
  const mine = ['attendance.view', 'attendance.mark', 'attendance.manage'];
  assert.deepEqual(PERMISSIONS.filter((p) => p.startsWith('attendance.')), mine);
  assert.deepEqual(PERMISSIONS, User.schema.path('permissions').caster.enumValues);
  assert.equal(schemas.updateUserPermissions.validate({ permissions: mine }).error, undefined);
  const has = (level) => ACCESS_LEVEL_DEFAULTS[level].filter((p) => p.startsWith('attendance.'));
  assert.deepEqual(has('fte'), ['attendance.view', 'attendance.mark']);
  assert.deepEqual(has('intern'), ['attendance.view', 'attendance.mark']);
  assert.deepEqual(has('admin'), mine);
});

test('every route is in the list above, needs a login, and needs its permission', async () => {
  const real = require('../routes/attendance').stack.filter((l) => l.route)
    .flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} /attendance${l.route.path}`));
  assert.deepEqual(real.sort(), ROUTES.map(([m, url]) => `${m} ${url}`).sort());

  await H.setPolicyRow();
  for (const [method, url, needs] of ROUTES) {
    const body = method === 'GET' ? undefined : {};
    const status = async (user) => (await app.api(method, url, user, body)).status;
    assert.equal(await status(null), 401, `${method} ${url} without a login`);
    assert.equal(await status(u.nobody), 403, `${method} ${url} without permission`);
    assert.equal(await status(u.bot), 403, `${method} ${url} as a service account`);
    if (needs !== 'attendance.view') assert.equal(await status(u.viewer), 403, `${method} ${url} with view only`);
    if (needs === 'superadmin') assert.equal(await status(u.manager), 403, `${method} ${url} as a manager`);
  }
});

// ---- the policy -------------------------------------------------------------------------------------------------

test('while the start date is unset the feature is off: punches are refused and nothing is written', async () => {
  for (const r of [await checkIn(u.ann), await checkOut(u.ann)]) assert.deepEqual([r.status, r.body.code], [403, 'ATTENDANCE_OFF']);
  assert.deepEqual((await app.api('GET', '/attendance/today', u.ann)).body.data, { enabled: false });
  assert.deepEqual((await app.api('GET', '/attendance/me', u.ann)).body.data, { enabled: false });
  assert.equal((await app.api('GET', '/attendance/policy', u.ann)).body.data.enabled, false);
  assert.equal(await AttendanceDay.countDocuments(), 0);
});

test('before a future start date the feature is announced but punches are refused', async () => {
  await H.setPolicyRow({ startDate: addDays(todayKey(), 3) });
  assert.deepEqual([(await checkIn(u.ann)).body.code, await AttendanceDay.countDocuments()], ['ATTENDANCE_OFF', 0]);
  const t = (await app.api('GET', '/attendance/today', u.ann)).body.data;
  assert.deepEqual([t.enabled, t.started, t.next], [true, false, null]);
});

test('the office location, its IP addresses and the caller\'s IP are shown to the superadmin only', async () => {
  await H.setPolicyRow({ officeIps: ['203.0.113.7'] });
  for (const who of [u.ann, u.manager]) {
    const p = (await app.api('GET', '/attendance/policy', who)).body.data;
    assert.deepEqual([p.office, p.officeIps, p.yourIp, p.radiusMeters, p.workStart], [undefined, undefined, undefined, 300, '09:30']);
  }
  const boss = (await app.api('GET', '/attendance/policy', u.boss, undefined, { 'x-forwarded-for': '198.51.100.9' })).body.data;
  assert.deepEqual([boss.office.lat, boss.officeIps, boss.yourIp], [H.OFFICE.lat, ['203.0.113.7'], '198.51.100.9']);
});

test('the superadmin sets the policy; bad combinations are refused; the audit entry has no coordinates or addresses', async () => {
  const put = (body) => app.api('PUT', '/attendance/policy', u.boss, body);
  const today = todayKey();
  assert.equal((await put({ startDate: today })).body.code, 'OFFICE_REQUIRED');
  assert.equal((await put({ office: H.OFFICE })).status, 200);
  assert.equal((await put({ startDate: addDays(today, -1) })).body.code, 'START_IN_PAST');
  assert.equal((await put({ ipCheckEnabled: true })).body.code, 'OFFICE_IPS_REQUIRED');
  assert.equal((await put({ workStart: '18:30' })).body.code, 'INVALID_HOURS');
  for (const bad of [{}, { startDate: '2027-02-30' }, { workStart: '9:30' }, { officeIps: ['10.0.0.0/8'] }, { officeIps: ['office'] }, { office: { lat: 91, lng: 0 } }, { office: { lat: 12 } }, { radiusMeters: 5 }, { graceMinutes: -1 }]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  }
  const ok = await put({ startDate: today, office: { ...H.OFFICE, ...H.north(100) }, officeIps: ['203.0.113.7', '203.0.113.7'], ipCheckEnabled: true, graceMinutes: 10, updatedBy: 'x', _id: 'other' });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.data.startDate, ok.body.data.officeIps, ok.body.data.graceMinutes], [today, ['203.0.113.7'], 10]);
  assert.equal(await AttendancePolicy.countDocuments(), 1);

  const logs = await AuditLog.find({ entity: 'attendance' }).sort({ createdAt: 1, _id: 1 }).lean();
  assert.equal(logs.length, 2); // the two that succeeded
  assert.match(logs[1].description, /moved 100 m/);
  assert.deepEqual([logs[1].changes.before.graceMinutes, logs[1].changes.after.graceMinutes, logs[1].changes.after.officeIpCount], [15, 10, 1]);
  assert.doesNotMatch(JSON.stringify(logs), /12\.9\d{3}|77\.59|203\.0\.113/);

  // Once the start date has passed, saving the form again (same start date) still works
  await H.setPolicyRow({ startDate: addDays(today, -10) });
  assert.equal((await put({ startDate: addDays(today, -10), graceMinutes: 20 })).status, 200);
  // Switching it off again keeps what was recorded
  await checkIn(u.ann);
  assert.equal((await put({ startDate: null })).body.data.enabled, false);
  assert.equal((await checkIn(u.bob)).body.code, 'ATTENDANCE_OFF');
  assert.equal(await AttendanceDay.countDocuments(), 1);
});

test('the superadmin can test a location while the feature is off; nothing is recorded', async () => {
  const run = (body) => app.api('POST', '/attendance/policy/test', u.boss, body);
  assert.equal((await run(at(10))).body.code, 'OFFICE_REQUIRED');
  await app.api('PUT', '/attendance/policy', u.boss, { office: H.OFFICE });
  assert.deepEqual((await run(at(42))).body.data, { verified: true, flags: [], distanceMeters: 42, accuracy: 20, radiusMeters: 300 });
  assert.deepEqual((await run(at(1200))).body.data.flags, ['OUTSIDE_GEOFENCE']);
  assert.deepEqual((await run({})).body.data.flags, ['NO_LOCATION']);
  assert.equal(await AttendanceDay.countDocuments(), 0);
});

// ---- check-in and check-out -------------------------------------------------------------------------------------

test('a day: check in, check out, and the server decides the time, mode and result', async () => {
  await H.setPolicyRow();
  const first = (await app.api('GET', '/attendance/today', u.ann)).body.data;
  assert.deepEqual([first.next, first.firstUse, first.mode], ['check_in', true, 'office']);

  const t0 = Date.now();
  const r = await checkIn(u.ann, { ...at(42), at: '2020-01-01T00:00:00Z', verified: false, mode: 'remote', date: '2020-01-01', user: String(u.bob._id) });
  assert.equal(r.status, 201);
  const d = r.body.data;
  assert.deepEqual([d.next, d.firstUse, d.mode, d.checkIn.verified, d.checkIn.distanceMeters, d.checkOut], ['check_out', false, 'office', true, 42, null]);
  assert.ok(Math.abs(new Date(d.checkIn.at) - t0) < 5000); // the server clock, not the client's

  const out = await checkOut(u.ann, at(1200));
  assert.equal(out.status, 200);
  assert.deepEqual([out.body.data.next, out.body.data.checkOut.flags, out.body.data.minutes], ['done', ['OUTSIDE_GEOFENCE'], 0]);

  const row = await AttendanceDay.findOne().lean();
  assert.deepEqual([String(row.user), row.date, row.corrected, row.history.map((h) => h.action)], [String(u.ann._id), todayKey(new Date(t0)), false, ['checked_in', 'checked_out']]);
  assert.equal((await app.api('GET', '/attendance/today', u.bob)).body.data.next, 'check_in'); // only ann's day changed
});

test('a second check-in, a check-out without a check-in and a second check-out are refused', async () => {
  await H.setPolicyRow();
  const refused = async (promise, code) => { const r = await promise; assert.deepEqual([r.status, r.body.code], [409, code]); };
  await refused(checkOut(u.ann), 'NOT_CHECKED_IN');
  await checkIn(u.ann);
  await refused(checkIn(u.ann), 'ALREADY_CHECKED_IN');
  await checkOut(u.ann);
  await refused(checkOut(u.ann), 'ALREADY_CHECKED_OUT');
  await refused(checkIn(u.ann), 'ALREADY_CHECKED_IN');
  assert.equal(await AttendanceDay.countDocuments(), 1);
});

test('simultaneous taps record one check-in and one check-out', async () => {
  await H.setPolicyRow();
  const ins = await Promise.all([1, 2, 3, 4].map(() => checkIn(u.ann)));
  assert.deepEqual(ins.map((r) => r.status).sort(), [201, 409, 409, 409]);
  const outs = await Promise.all([1, 2, 3, 4].map(() => checkOut(u.ann)));
  assert.deepEqual(outs.map((r) => r.status).sort(), [200, 409, 409, 409]);
  assert.equal((await AttendanceDay.findOne().lean()).history.length, 2);
});

test('a denied location never blocks the punch; bad coordinates are refused', async () => {
  await H.setPolicyRow();
  for (const bad of [{ lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: 12 }, { lng: 77 }, { ...at(1), accuracy: -1 }, { ...at(1), accuracy: 10001 }, { note: 'x'.repeat(201) }, { lat: 'north', lng: 1 }]) {
    assert.equal((await checkIn(u.ann, bad)).status, 400, JSON.stringify(bad));
  }
  const r = await checkIn(u.ann, {});
  assert.deepEqual([r.status, r.body.data.checkIn.verified, r.body.data.checkIn.flags], [201, false, ['NO_LOCATION']]);
});

test('remote people are verified wherever they are; workMode defaults to office', async () => {
  await H.setPolicyRow();
  assert.equal(u.ann.workMode, 'office');
  const r = (await checkIn(u.rem, { lat: 28.6139, lng: 77.209, accuracy: 900 })).body.data;
  assert.deepEqual([r.mode, r.checkIn.verified, r.checkIn.flags, r.checkIn.distanceMeters], ['remote', true, [], undefined]);
  // The mode is fixed at check-in: changing it during the day does not change how the check-out is judged
  await User.updateOne({ _id: u.rem._id }, { $set: { workMode: 'office' } });
  assert.deepEqual((await checkOut(u.rem, {})).body.data.checkOut.verified, true);
});

test('office network: a matching IP verifies a punch without GPS, only when the check is on', async () => {
  const from = { 'x-forwarded-for': '203.0.113.7' };
  await H.setPolicyRow({ officeIps: ['203.0.113.7'] });
  assert.equal((await checkIn(u.ann, {}, from)).body.data.checkIn.verified, false);
  await H.setPolicyRow({ officeIps: ['203.0.113.7'], ipCheckEnabled: true });
  const p = (await checkIn(u.bob, {}, from)).body.data.checkIn;
  assert.deepEqual([p.verified, p.ipMatched, p.flags], [true, true, []]);
  assert.deepEqual((await checkOut(u.bob, {}, { 'x-forwarded-for': '198.51.100.1' })).body.data.checkOut.flags, ['NO_LOCATION']);
});

test('a flagged punch can be explained once; a verified one cannot', async () => {
  await H.setPolicyRow();
  const note = (user, punch, text) => app.api('POST', '/attendance/note', user, { punch, note: text });
  await checkIn(u.ann, at(1200));
  assert.equal((await note(u.ann, 'checkIn', '  ')).status, 400);
  assert.equal((await note(u.ann, 'history', 'x')).status, 400);
  const before = (await AttendanceDay.findOne().lean()).checkIn;
  assert.equal((await note(u.ann, 'checkIn', 'Client visit')).body.data.checkIn.note, 'Client visit');
  assert.deepEqual((await AttendanceDay.findOne().lean()).checkIn, { ...before, note: 'Client visit' }); // nothing else changed
  assert.equal((await note(u.ann, 'checkIn', 'Second')).body.code, 'NOTE_NOT_ALLOWED');
  assert.equal((await note(u.ann, 'checkOut', 'Too soon')).body.code, 'NOTE_NOT_ALLOWED');
  await checkIn(u.bob);
  assert.equal((await note(u.bob, 'checkIn', 'No need')).body.code, 'NOTE_NOT_ALLOWED');
});

test('punches are audited by id and outcome only, and limited to 10 a minute for each person', async () => {
  await H.setPolicyRow();
  await checkIn(u.ann, at(1200), { 'x-forwarded-for': '203.0.113.7' });
  const [log] = await AuditLog.find({ entity: 'attendance' }).lean();
  assert.match(log.description, /flagged: OUTSIDE_GEOFENCE/);
  assert.equal(log.ipAddress, undefined);
  assert.doesNotMatch(JSON.stringify(log), /12\.9\d{3}|77\.5|203\.0/);
  for (let i = 0; i < 9; i += 1) assert.equal((await checkIn(u.ann)).status, 409);
  assert.equal((await checkIn(u.ann)).status, 429);
  assert.equal((await checkIn(u.bob)).status, 201); // same office address, someone else
});

// ---- the IST day ------------------------------------------------------------------------------------------------

test('23:59 IST and 00:01 IST are different days, and a check-out never crosses midnight', async () => {
  await H.setPolicyRow();
  const run = (fn, now) => service[fn]({ user: u.ann, location: at(10), now });
  const late = await run('checkIn', ist('2027-02-08', '23:59:00'));
  assert.equal(late.date, '2027-02-08'); // 18:29 UTC
  await rejectsWith(run('checkOut', ist('2027-02-09', '00:01:00')), 409, 'NOT_CHECKED_IN');
  const next = await run('checkIn', ist('2027-02-09', '00:01:00'));
  assert.equal(next.date, '2027-02-09'); // still 8 February in UTC
  assert.equal((await AttendanceDay.findOne({ date: '2027-02-08' })).checkOut, undefined);
});

test('punches open on the start date itself, not a minute before', async () => {
  await H.setPolicyRow({ startDate: '2027-02-08' });
  const run = (now) => service.checkIn({ user: u.ann, location: at(10), now });
  await rejectsWith(run(ist('2027-02-07', '23:59:59')), 403, 'ATTENDANCE_OFF');
  assert.equal((await run(ist('2027-02-08', '00:00:00'))).date, '2027-02-08');
});

// ---- my month ---------------------------------------------------------------------------------------------------

test('my month lists every day with its status, and adds up the totals', async () => {
  await H.setPolicyRow({ startDate: '2027-02-03' });
  const day = async (user, date, inTime, outTime, loc = at(10)) => {
    await service.checkIn({ user, location: loc, now: ist(date, inTime) });
    if (outTime) await service.checkOut({ user, location: at(10), now: ist(date, outTime) });
  };
  await day(u.ann, '2027-02-03', '09:30:00', '18:30:00');
  await day(u.ann, '2027-02-04', '10:00:00', '18:00:00'); // late and left early
  await day(u.ann, '2027-02-05', '09:30:00', null, null); // missed check-out, no location
  await day(u.ann, '2027-02-07', '11:00:00', '12:00:00'); // a Sunday
  await day(u.bob, '2027-02-06', '09:30:00', '18:30:00');
  const m = await service.getMonth({ user: u.ann, month: '2027-02', now: ist('2027-02-08', '10:00:00') });
  assert.equal(m.days.length, 28);
  const s = Object.fromEntries(m.days.map((d) => [d.date.slice(8), [d.status, ...d.tags].join(' ')]));
  assert.deepEqual([s['02'], s['03'], s['04'], s['05'], s['06'], s['07'], s['08'], s['09'], s['14']], [
    'not_tracked', 'present', 'present late left_early', 'present missed_check_out unverified', 'absent', 'day_off worked_day_off', 'not_checked_in_yet', 'upcoming', 'day_off'
  ]);
  assert.deepEqual(m.totals, { present: 3, wfh: 0, late: 1, leftEarly: 1, missedCheckOut: 1, unverified: 1, absent: 1, onLeave: 0, workedDaysOff: 1, minutes: 540 + 480 + 540 + 60, extraMinutes: 0 });

  const over = await app.api('GET', `/attendance/me?month=2027-02&user=${u.bob._id}`, u.ann); // asking for someone else's month changes nothing
  assert.equal(over.body.data.days.filter((d) => d.checkIn).length, 4);
  for (const bad of ['2027-13', '2027-2', 'now']) assert.equal((await app.api('GET', `/attendance/me?month=${bad}`, u.ann)).status, 400);
});

// ---- Saturdays --------------------------------------------------------------------------------------------------

test('a working Saturday is WFH for everyone: the location is not checked, and remote staff stay remote', async () => {
  await H.setPolicyRow({ startDate: '2027-02-01' });
  const run = (fn, user, time, location) => service[fn]({ user, location, now: ist('2027-02-13', time) });
  const today = (user, time) => service.getToday({ user, now: ist('2027-02-13', time) });
  const first = await today(u.ann, '09:00:00');
  assert.deepEqual([first.mode, first.status, first.tags, first.autoCheckOut], ['wfh', 'not_checked_in_yet', ['wfh_day'], false]);
  const day = await run('checkIn', u.ann, '09:30:00', at(9000));
  assert.deepEqual([day.mode, day.checkIn.verified, day.checkIn.flags, day.checkIn.distanceMeters], ['wfh', true, [], undefined]);
  const out = await run('checkOut', u.ann, '18:30:00', null);
  assert.deepEqual([out.checkOut.verified, out.checkOut.flags], [true, []]);
  assert.equal((await today(u.ann, '19:00:00')).status, 'wfh');
  assert.equal((await run('checkIn', u.rem, '09:30:00', null)).mode, 'remote');
  assert.equal((await today(u.rem, '10:00:00')).status, 'present');
});

test('a Saturday starts at IST midnight, and a holiday Saturday stays a day off with the location checked', async () => {
  await H.setPolicyRow({ startDate: '2027-02-01' });
  const run = (user, now) => service.checkIn({ user, location: at(9000), now });
  assert.equal((await run(u.ann, ist('2027-02-12', '23:59:59'))).mode, 'office'); // Friday
  assert.equal((await run(u.bob, ist('2027-02-13', '00:00:00'))).mode, 'wfh'); // still Friday in UTC
  const holiday = await run(u.ann, ist('2027-05-01', '10:00:00')); // May Day, a Saturday
  assert.deepEqual([holiday.mode, holiday.checkIn.flags], ['office', ['OUTSIDE_GEOFENCE']]);
  const t = await service.getToday({ user: u.ann, now: ist('2027-05-01', '11:00:00') });
  assert.deepEqual([t.status, t.tags, t.holiday], ['day_off', ['worked_day_off', 'unverified'], 'May Day']);
});

// ---- work mode --------------------------------------------------------------------------------------------------

test('work mode is changed with users.edit only, checked, and audited', async () => {
  const editor = await H.mkUser('editor@x.com', { permissions: ['users.view', 'users.edit'] });
  const put = (who, workMode) => app.api('PUT', `/users/${u.ann._id}`, who, { workMode });
  assert.equal((await put(u.ann, 'remote')).status, 403);
  assert.equal((await put(editor, 'moon')).status, 400);
  assert.equal((await put(editor, 'remote')).body.data.workMode, 'remote');
  await put(editor, 'remote'); // no change, no second entry
  const logs = await AuditLog.find({ entity: 'user' }).lean();
  assert.deepEqual(logs.map((l) => [String(l.entityId), l.description]), [[String(u.ann._id), 'Changed work mode from office to remote']]);
});

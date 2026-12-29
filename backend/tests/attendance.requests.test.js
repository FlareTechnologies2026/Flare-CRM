// WFH requests, attendance corrections, the superadmin's WFH days, and their emails. In-memory MongoDB; no email is ever
// sent (attendanceHttp.js records them). Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./attendanceHttp');

const { AttendanceDay, AttendanceRequest, AuditLog, User, WfhDeclaration, mail } = H;
const service = require('../services/attendance');
const requests = require('../services/attendanceRequests');
const emails = require('../services/attendanceEmails');
const { todayKey, addDays, weekdayOf } = require('../utils/istDate');
const { isWorkingDay } = require('../utils/leaveDays');

let app;
let u;
before(async () => { app = await H.start(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.reset();
  await H.setPolicyRow({ startDate: '2027-02-01' });
  u = {
    boss: await H.mkUser('boss@x.com', { role: 'superadmin' }),
    ann: await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE }),
    bob: await H.mkUser('bob@x.com', { permissions: H.EMPLOYEE }),
    rem: await H.mkUser('rem@x.com', { permissions: H.EMPLOYEE, workMode: 'remote' }),
    manager: await H.mkUser('manager@x.com', { permissions: [...H.EMPLOYEE, 'attendance.manage'] })
  };
});

const DAY = '2027-02-08'; // a Monday
const NOW = new Date('2027-02-10T12:00:00+05:30'); // the Wednesday after
const REASON = 'Plumber is coming in';
const ist = (date, time) => new Date(`${date}T${time}+05:30`);
const at = (meters) => ({ ...H.north(meters), accuracy: 20 });
const rejectsWith = (promise, status, code) => assert.rejects(promise, (e) => { assert.deepEqual([e.statusCode, e.errorCode], [status, code]); return true; });

const ask = (user, over = {}) => requests.createRequest({ user, type: 'wfh', date: '2027-02-11', reason: REASON, now: NOW, ...over });
const fix = (user, over = {}) => ask(user, { type: 'correction', date: DAY, ...over });
const decide = (request, status = 'Approved', over = {}) => requests.decide({ id: request._id, actor: u.manager, status, now: NOW, ...over });
const declare = (over = {}) => requests.declareWfh({ actor: u.boss, date: '2027-02-11', scope: 'all', reason: 'Office is closed', now: NOW, ...over });
const punch = (kind, user, date, time, location = at(10)) => service[kind]({ user, location, now: ist(date, time) });
const statusOn = async (user, date, now = NOW) => {
  const d = (await service.getMonth({ user, month: date.slice(0, 7), now })).days.find((x) => x.date === date);
  return [d.status, ...d.tags].join(' ');
};
// Not a Saturday: those are WFH already
const nextWorkingDay = () => { let d = addDays(todayKey(), 1); while (!isWorkingDay(d) || weekdayOf(d) === 6) d = addDays(d, 1); return d; };

// ---- WFH requests -----------------------------------------------------------------------------------------------

test('an approved WFH day is verified anywhere, shows as WFH, and stores no distance', async () => {
  const r = await ask(u.ann);
  assert.equal(r.status, 'Pending');
  assert.equal(await statusOn(u.ann, '2027-02-11'), 'upcoming'); // asking is not enough
  await decide(r);
  assert.equal(await statusOn(u.ann, '2027-02-11'), 'upcoming wfh_day');
  const day = await punch('checkIn', u.ann, '2027-02-11', '09:40:00', at(9000));
  assert.deepEqual([day.mode, day.checkIn.verified, day.checkIn.distanceMeters], ['wfh', true, undefined]);
  await punch('checkOut', u.ann, '2027-02-11', '18:29:00', null);
  assert.equal(await statusOn(u.ann, '2027-02-11', ist('2027-02-12', '10:00:00')), 'wfh');
  // Nobody else, and no other day
  assert.equal((await punch('checkIn', u.bob, '2027-02-11', '09:40:00', at(9000))).mode, 'office');
  assert.equal((await punch('checkIn', u.ann, '2027-02-12', '09:40:00')).mode, 'office');
});

test('a WFH day without a check-in is absent, like any other day', async () => {
  await decide(await ask(u.ann));
  assert.equal(await statusOn(u.ann, '2027-02-11', ist('2027-02-12', '10:00:00')), 'absent');
});

test('WFH approved after checking in: the day becomes WFH, is no longer unverified, and the check-out is not located', async () => {
  const r = await ask(u.ann, { date: '2027-02-10' });
  await punch('checkIn', u.ann, '2027-02-10', '09:40:00', at(9000));
  assert.equal(await statusOn(u.ann, '2027-02-10'), 'present unverified');
  await decide(r);
  assert.equal(await statusOn(u.ann, '2027-02-10'), 'wfh');
  const out = await punch('checkOut', u.ann, '2027-02-10', '18:29:00', at(9000));
  assert.deepEqual([out.mode, out.checkOut.verified, out.checkOut.distanceMeters], ['office', true, undefined]); // mode stays as at check-in
});

test('WFH is refused for past dates, days off, leave, remote staff and days already covered', async () => {
  await rejectsWith(ask(u.ann, { date: '2027-02-09' }), 400, 'PAST_DATE');
  await rejectsWith(ask(u.ann, { date: '2027-02-14' }), 400, 'DAY_OFF'); // a Sunday
  await rejectsWith(ask(u.rem), 400, 'ALREADY_WFH');
  await H.addLeave(u.bob, '2027-02-11', '2027-02-11');
  await rejectsWith(ask(u.bob), 409, 'ON_LEAVE');
  assert.equal((await ask(u.ann, { date: '2027-02-10' })).date, '2027-02-10'); // today is fine
  await decide(await ask(u.ann));
  await rejectsWith(ask(u.ann), 409, 'ALREADY_WFH');
  await H.setPolicyRow({ startDate: '2027-03-01' });
  await rejectsWith(ask(u.ann, { date: '2027-02-12' }), 400, 'BEFORE_START');
});

test('one waiting request of a type per day, even when several are sent at once', async () => {
  const all = await Promise.allSettled([1, 2, 3, 4].map(() => ask(u.ann)));
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(all.filter((r) => r.status === 'rejected').every((r) => r.reason.errorCode === 'ALREADY_REQUESTED'));
  await requests.cancel({ id: (await AttendanceRequest.findOne())._id, actor: u.ann });
  await ask(u.ann); // free again after cancelling
});

// ---- corrections ------------------------------------------------------------------------------------------------

test('an approved correction fills in a missed check-out and keeps the original in history, without coordinates', async () => {
  await punch('checkIn', u.ann, DAY, '10:10:00', at(1200));
  assert.equal(await statusOn(u.ann, DAY), 'present late auto_checked_out unverified');
  const r = await fix(u.ann, { checkInAt: '09:40', checkOutAt: '18:29' });
  assert.equal(await statusOn(u.ann, DAY), 'present late auto_checked_out unverified'); // nothing changes until it is approved
  await decide(r);
  const m = await service.getMonth({ user: u.ann, month: '2027-02', now: NOW });
  const d = m.days.find((x) => x.date === DAY);
  assert.deepEqual([d.status, d.tags, d.minutes], ['present', [], 529]);
  assert.deepEqual([d.checkIn.corrected, d.checkIn.lat, d.checkIn.distanceMeters], [true, undefined, undefined]);

  const row = await AttendanceDay.findOne({ user: u.ann._id, date: DAY }).lean();
  assert.equal(row.corrected, true);
  const h = row.history[1];
  assert.deepEqual([h.action, String(h.by), String(h.request)], ['corrected', String(u.manager._id), String(r._id)]);
  assert.deepEqual([h.before.checkIn.at, h.before.checkIn.distanceMeters, h.before.checkIn.flags], [ist(DAY, '10:10:00'), 1200, ['OUTSIDE_GEOFENCE']]);
  assert.equal(h.before.checkOut, undefined);
  assert.doesNotMatch(JSON.stringify(row.history), /"lat"|"lng"|"accuracy"/);
});

test('correcting one time leaves the other as it was; a day with nothing recorded is created', async () => {
  await punch('checkIn', u.ann, DAY, '09:30:00', at(42));
  await decide(await fix(u.ann, { checkOutAt: '18:30' }));
  const ann = await AttendanceDay.findOne({ user: u.ann._id }).lean();
  assert.deepEqual([ann.checkIn.distanceMeters, ann.checkIn.corrected, ann.checkOut.corrected], [42, undefined, true]);
  await decide(await fix(u.bob, { checkInAt: '09:30', checkOutAt: '18:30' }));
  const bob = await AttendanceDay.findOne({ user: u.bob._id }).lean();
  assert.deepEqual([bob.mode, bob.date, bob.checkIn.at], ['office', DAY, ist(DAY, '09:30:00')]);
  await decide(await fix(u.rem, { checkInAt: '09:30' }));
  assert.equal((await AttendanceDay.findOne({ user: u.rem._id })).mode, 'remote');
});

test('the correction window is today and the last 7 days, and follows the policy', async () => {
  const times = { checkInAt: '09:30', checkOutAt: '10:30' };
  await fix(u.ann, { ...times, date: '2027-02-10' });
  await fix(u.ann, { ...times, date: '2027-02-03' });
  await rejectsWith(fix(u.ann, { ...times, date: '2027-02-02' }), 400, 'OUTSIDE_CORRECTION_WINDOW');
  await rejectsWith(fix(u.ann, { ...times, date: '2027-02-11' }), 400, 'OUTSIDE_CORRECTION_WINDOW');
  await H.setPolicyRow({ correctionWindowDays: 2 });
  await rejectsWith(fix(u.ann, { ...times, date: '2027-02-05' }), 400, 'OUTSIDE_CORRECTION_WINDOW');
  // Asked for in time, decided later: still fine
  const r = await fix(u.bob, { ...times, date: '2027-02-08' });
  assert.equal((await decide(r, 'Approved', { now: ist('2027-02-20', '10:00:00') })).status, 'Approved');
});

test('impossible times are refused', async () => {
  await rejectsWith(fix(u.ann, { checkOutAt: '18:30' }), 400, 'CHECK_IN_REQUIRED');
  await rejectsWith(fix(u.ann, { checkInAt: '18:30', checkOutAt: '09:30' }), 400, 'INVALID_TIMES');
  await rejectsWith(fix(u.ann, { checkInAt: '09:30', checkOutAt: '09:30' }), 400, 'INVALID_TIMES');
  await rejectsWith(fix(u.ann, { date: '2027-02-10', checkInAt: '12:01' }), 400, 'INVALID_TIMES'); // still to come
  await punch('checkIn', u.ann, DAY, '09:30:00');
  await punch('checkOut', u.ann, DAY, '13:00:00');
  await rejectsWith(fix(u.ann, { checkInAt: '14:00' }), 400, 'INVALID_TIMES'); // after the recorded check-out
});

test('a correction is checked again when approved; if it no longer fits, it stays waiting and the day is untouched', async () => {
  const r = await fix(u.ann, { date: '2027-02-10', checkInAt: '11:00' });
  await punch('checkIn', u.ann, '2027-02-10', '12:05:00');
  await punch('checkOut', u.ann, '2027-02-10', '12:10:00');
  await AttendanceRequest.updateOne({ _id: r._id }, { $set: { checkInAt: ist('2027-02-10', '13:00:00') } });
  await rejectsWith(decide(r), 400, 'INVALID_TIMES');
  assert.equal((await AttendanceRequest.findById(r._id)).status, 'Pending');
  assert.equal((await AttendanceDay.findOne({ user: u.ann._id })).corrected, false);
});

test('if the day changes during the approval, nothing is overwritten and the request is waiting again', async () => {
  const r = await fix(u.ann, { date: '2027-02-10', checkInAt: '09:30' });
  // A check-in arrives after the approver's read of the day and before the write
  const real = AttendanceRequest.findOneAndUpdate;
  AttendanceRequest.findOneAndUpdate = async function patched(...args) {
    AttendanceRequest.findOneAndUpdate = real;
    const updated = await real.apply(this, args);
    await punch('checkIn', u.ann, '2027-02-10', '12:00:01');
    return updated;
  };
  try { await rejectsWith(decide(r), 409, 'DAY_CHANGED'); } finally { AttendanceRequest.findOneAndUpdate = real; }
  const day = await AttendanceDay.findOne({ user: u.ann._id }).lean();
  assert.deepEqual([day.checkIn.at, day.corrected, day.history.length], [ist('2027-02-10', '12:00:01'), false, 1]);
  const again = await AttendanceRequest.findById(r._id).lean();
  assert.deepEqual([again.status, again.reviewedBy, again.history.length], ['Pending', undefined, 1]);
  await decide(r); // and it can be decided after another look
  assert.deepEqual((await AttendanceDay.findOne({ user: u.ann._id })).checkIn.at, ist('2027-02-10', '09:30:00'));
});

// ---- Saturdays and automatic check-out --------------------------------------------------------------------------

test('on a working Saturday nothing needs asking or declaring; a holiday Saturday is still a day off', async () => {
  await rejectsWith(ask(u.ann, { date: '2027-02-13' }), 409, 'ALREADY_WFH');
  await rejectsWith(ask(u.ann, { date: '2027-05-01' }), 400, 'DAY_OFF'); // May Day
  await rejectsWith(declare({ date: '2027-02-13' }), 409, 'ALREADY_DECLARED');
  await rejectsWith(declare({ date: '2027-05-01' }), 400, 'DAY_OFF');
  assert.equal(await statusOn(u.ann, '2027-02-13'), 'upcoming wfh_day');
  assert.equal(await statusOn(u.ann, '2027-05-01'), 'day_off');
  assert.deepEqual([await WfhDeclaration.countDocuments(), await AttendanceRequest.countDocuments()], [0, 0]);
});

test('a correction on a Saturday with nothing recorded creates a WFH day', async () => {
  await decide(await fix(u.ann, { date: '2027-02-06', checkInAt: '09:30', checkOutAt: '18:30' }));
  assert.equal((await AttendanceDay.findOne({ user: u.ann._id })).mode, 'wfh');
  assert.equal(await statusOn(u.ann, '2027-02-06'), 'wfh');
});

test('an approved correction replaces the automatic check-out with the real one', async () => {
  await punch('checkIn', u.ann, DAY, '09:30:00');
  const day = async () => (await service.getMonth({ user: u.ann, month: '2027-02', now: NOW })).days.find((x) => x.date === DAY);
  let d = await day();
  assert.deepEqual([d.autoCheckOut, d.minutes, d.checkOut, d.tags], [true, 540, null, ['auto_checked_out']]);
  assert.equal((await AttendanceDay.findOne({ user: u.ann._id })).checkOut, undefined); // nothing was written
  const r = await fix(u.ann, { checkOutAt: '13:00' });
  assert.equal((await day()).minutes, 540); // a waiting request changes nothing
  await decide(r);
  d = await day();
  assert.deepEqual([d.autoCheckOut, d.minutes, d.checkOut.corrected, d.tags], [false, 210, true, ['left_early']]);
});

test('a correction cannot put a time after the working day ends', async () => {
  await rejectsWith(fix(u.ann, { checkInAt: '09:30', checkOutAt: '18:31' }), 400, 'INVALID_TIMES');
  await rejectsWith(fix(u.ann, { checkInAt: '18:30' }), 400, 'INVALID_TIMES');
});

// ---- deciding ---------------------------------------------------------------------------------------------------

test('two decisions at once: one wins, the other gets 409, and the day is written once', async () => {
  const r = await fix(u.ann, { checkInAt: '09:30', checkOutAt: '18:30' });
  const both = await Promise.allSettled([decide(r), decide(r, 'Approved', { actor: u.boss }), decide(r, 'Rejected', { comment: 'Not possible' })]);
  const lost = both.filter((x) => x.status === 'rejected');
  assert.equal(lost.length, 2);
  assert.ok(lost.every((x) => x.reason.statusCode === 409 && x.reason.errorCode === 'STATUS_CHANGED'));
  const { status } = await AttendanceRequest.findById(r._id);
  const day = await AttendanceDay.findOne({ user: u.ann._id }).lean();
  assert.equal(day ? day.history.length : 0, status === 'Approved' ? 1 : 0);
  await rejectsWith(requests.cancel({ id: r._id, actor: u.ann }), 409, 'STATUS_CHANGED');
});

test('nobody decides their own request, not even a manager or the superadmin', async () => {
  for (const who of [u.manager, u.boss]) {
    const r = await ask(who);
    await rejectsWith(decide(r, 'Approved', { actor: who }), 403, 'SELF_REVIEW');
    await rejectsWith(decide(r, 'Rejected', { actor: who, comment: 'Changed my mind' }), 403, 'SELF_REVIEW');
  }
});

test('rejecting needs a reason and changes nothing in the day', async () => {
  const r = await fix(u.ann, { checkInAt: '09:30' });
  await rejectsWith(decide(r, 'Rejected', { comment: 'no' }), 400, 'REASON_REQUIRED');
  const done = await decide(r, 'Rejected', { comment: 'You were not in' });
  assert.deepEqual([done.status, done.reviewComment, done.history.map((h) => h.action)], ['Rejected', 'You were not in', ['submitted', 'rejected']]);
  assert.equal(await AttendanceDay.countDocuments(), 0);
});

// ---- the superadmin's WFH days ----------------------------------------------------------------------------------

test('a declared day covers everyone, or only the people named; removing it ends that', async () => {
  const some = await declare({ scope: 'users', users: [String(u.ann._id)] });
  assert.deepEqual([await statusOn(u.ann, '2027-02-11'), await statusOn(u.bob, '2027-02-11')], ['upcoming wfh_day', 'upcoming']);
  const all = await declare({ date: '2027-02-12' });
  assert.equal(await statusOn(u.bob, '2027-02-12'), 'upcoming wfh_day');
  assert.equal((await punch('checkIn', u.bob, '2027-02-12', '09:30:00', null)).mode, 'wfh');
  assert.equal((await punch('checkIn', u.rem, '2027-02-12', '09:30:00', null)).mode, 'remote');
  await rejectsWith(ask(u.ann), 409, 'ALREADY_WFH');

  await requests.removeWfh({ id: some._id, actor: u.boss, reason: 'Plans changed', now: NOW });
  assert.equal(await statusOn(u.ann, '2027-02-11'), 'upcoming');
  const row = await WfhDeclaration.findById(some._id).lean();
  assert.deepEqual([row.isActive, row.deleteReason, String(row.deletedBy)], [false, 'Plans changed', String(u.boss._id)]); // kept, not erased
  await assert.rejects(requests.removeWfh({ id: some._id, actor: u.boss, reason: 'Again', now: NOW }), { statusCode: 404 });
  await rejectsWith(requests.removeWfh({ id: all._id, actor: u.boss, reason: 'Too late', now: ist('2027-02-13', '00:00:00') }), 400, 'PAST_DATE');
});

test('WFH days: not in the past, not on a day off, once for everyone, and for active people only', async () => {
  await rejectsWith(declare({ date: '2027-02-09' }), 400, 'PAST_DATE');
  await rejectsWith(declare({ date: '2027-02-14' }), 400, 'DAY_OFF');
  const both = await Promise.allSettled([declare(), declare()]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(both.find((r) => r.status === 'rejected').reason.errorCode, 'ALREADY_DECLARED');
  await User.updateOne({ _id: u.bob._id }, { $set: { isActive: false } });
  await rejectsWith(declare({ date: '2027-02-12', scope: 'users', users: [String(u.bob._id)] }), 400, 'UNKNOWN_PERSON');
  // Removed, the day can be declared again
  await requests.removeWfh({ id: (await WfhDeclaration.findOne())._id, actor: u.boss, reason: 'Plans changed', now: NOW });
  await declare();
});

// ---- over HTTP --------------------------------------------------------------------------------------------------

test('input is checked: types, times, reasons, and a WFH request cannot carry times', async () => {
  await H.setPolicyRow({ startDate: todayKey() });
  const post = async (body) => (await app.api('POST', '/attendance/requests', u.ann, body)).status;
  const ok = { type: 'correction', date: todayKey(), checkInAt: '00:00', reason: REASON };
  for (const bad of [{}, { ...ok, type: 'leave' }, { ...ok, date: '2027-02-30' }, { ...ok, checkInAt: '9:30' }, { ...ok, checkInAt: new Date().toISOString() }, { ...ok, checkInAt: undefined },
    { ...ok, reason: 'too short' }, { ...ok, reason: '            ' }, { type: 'wfh', date: nextWorkingDay(), checkInAt: '09:30', reason: REASON }]) {
    assert.equal(await post(bad), 400, JSON.stringify(bad));
  }
  const r = await app.api('POST', '/attendance/requests', u.ann, { ...ok, status: 'Approved', user: String(u.bob._id), reviewedBy: String(u.ann._id) });
  assert.deepEqual([r.status, r.body.data.status, r.body.data.user, r.body.data.reviewedBy], [201, 'Pending', String(u.ann._id), undefined]);
  for (const bad of [{ date: nextWorkingDay(), scope: 'users', reason: 'Closed' }, { date: nextWorkingDay(), scope: 'users', users: [], reason: 'Closed' }, { date: nextWorkingDay(), scope: 'all', reason: '' }]) {
    assert.equal((await app.api('POST', '/attendance/wfh-days', u.boss, bad)).status, 400, JSON.stringify(bad));
  }
});

test('who sees which requests, and what they may do with them', async () => {
  await H.setPolicyRow({ startDate: todayKey() });
  const send = async (who) => (await app.api('POST', '/attendance/requests', who, { type: 'correction', date: todayKey(), checkInAt: '00:00', reason: REASON })).body.data._id;
  const annId = await send(u.ann);
  const managerId = await send(u.manager);
  const list = async (who, query = '') => (await app.api('GET', `/attendance/requests${query}`, who)).body.data.map((r) => [r._id, r.canCancel, r.canReview]);
  assert.deepEqual(await list(u.ann), [[annId, true, false]]);
  assert.deepEqual(await list(u.bob), []);
  assert.deepEqual(await list(u.manager, '?status=Pending'), [[annId, false, true], [managerId, true, false]]);
  assert.deepEqual(await list(u.manager, '?mine=1'), [[managerId, true, false]]);
  const full = (await app.api('GET', '/attendance/requests?status=Pending', u.manager)).body;
  assert.deepEqual(full.data[0].recorded, { checkInAt: null, checkOutAt: null });
  assert.equal(full.pagination.total, 2);
  assert.doesNotMatch(JSON.stringify(full), /@x\.com|password/);

  const act = async (who, method, url, body = {}) => (await app.api(method, `/attendance/requests/${url}`, who, body)).status;
  assert.equal(await act(u.ann, 'PATCH', `${annId}/status`, { status: 'Approved' }), 403);
  assert.equal(await act(u.bob, 'POST', `${annId}/cancel`), 404); // someone else's
  assert.equal(await act(u.manager, 'PATCH', 'nonsense/status', { status: 'Approved' }), 404);
  assert.equal(await act(u.manager, 'PATCH', `${annId}/status`, { status: 'Cancelled' }), 400);
  assert.equal(await act(u.manager, 'PATCH', `${annId}/status`, { status: 'Approved' }), 200);
  assert.equal(await act(u.manager, 'POST', `${managerId}/cancel`), 200);
  const logs = await AuditLog.find({ entity: 'attendance' }).lean();
  assert.equal(logs.length, 4);
  assert.doesNotMatch(JSON.stringify(logs), /Plumber/); // reasons stay out of the audit log
});

test('WFH days are changed by the superadmin only; others see just the days that cover them', async () => {
  await H.setPolicyRow({ startDate: todayKey() });
  const date = nextWorkingDay();
  const add = (who, body) => app.api('POST', '/attendance/wfh-days', who, { date, reason: 'Office is closed', ...body });
  assert.equal((await add(u.manager, { scope: 'all' })).status, 403);
  const made = await add(u.boss, { scope: 'users', users: [String(u.ann._id)] });
  assert.equal(made.status, 201);
  const list = async (who) => (await app.api('GET', '/attendance/wfh-days', who)).body.data;
  assert.equal((await list(u.boss))[0].users[0].firstName, 'Una');
  assert.deepEqual((await list(u.ann)).map((d) => [d.date, d.users]), [[date, undefined]]);
  assert.deepEqual(await list(u.bob), []);
  const del = (who, body) => app.api('DELETE', `/attendance/wfh-days/${made.body.data._id}`, who, body);
  assert.equal((await del(u.manager, { reason: 'Plans changed' })).status, 403);
  assert.equal((await del(u.boss, {})).status, 400);
  assert.equal((await del(u.boss, { reason: 'Plans changed' })).status, 200);
  assert.deepEqual(await list(u.ann), []);
});

test('while the feature is off, nothing can be requested, decided or declared', async () => {
  const r = await ask(u.ann);
  await H.AttendancePolicy.updateOne({ _id: 'default' }, { $unset: { startDate: 1 } });
  for (const act of [() => ask(u.bob), () => decide(r), () => declare()]) await rejectsWith(act(), 403, 'ATTENDANCE_OFF');
});

// ---- emails -----------------------------------------------------------------------------------------------------

test('a request emails the active approvers, never the person asking', async () => {
  await H.mkUser('left@x.com', { permissions: ['attendance.manage'], isActive: false });
  await H.mkUser('bot@x.com', { permissions: ['attendance.manage'], isServiceAccount: true });
  await emails.requestSubmitted(await fix(u.ann, { checkInAt: '09:30', checkOutAt: '18:30', reason: 'Forgot <b>both</b> times' }));
  assert.deepEqual(mail.sent.map((m) => m.to).sort(), ['boss@x.com', 'manager@x.com']);
  const m = mail.sent[0];
  assert.match(m.subject, /Una ann \(attendance correction\)/);
  assert.match(m.text, /8 Feb 2027[\s\S]*9:30[\s\S]*6:30/);
  assert.match(m.html, /Forgot &lt;b&gt;both/);
  assert.match(m.html, /\/attendance\?tab=team"/);
  assert.doesNotMatch(m.html, /<b>both/);
  mail.sent.length = 0;
  await emails.requestSubmitted(await ask(u.manager));
  assert.deepEqual(mail.sent.map((x) => x.to), ['boss@x.com']);
});

test('a decision emails the person who asked, with the comment', async () => {
  await emails.requestDecided(await decide(await ask(u.ann), 'Rejected', { comment: 'Client visit that day' }));
  assert.deepEqual(mail.sent.map((m) => m.to), ['ann@x.com']);
  assert.match(mail.sent[0].subject, /was not approved/);
  assert.match(mail.sent[0].text, /Client visit that day/);
});

test('a WFH day emails the people it covers, when declared and when removed', async () => {
  const day = await declare();
  await emails.wfhDay(day);
  assert.deepEqual(mail.sent.map((m) => m.to).sort(), ['ann@x.com', 'bob@x.com', 'manager@x.com']); // not remote staff, not the superadmin
  mail.sent.length = 0;
  const one = await declare({ date: '2027-02-12', scope: 'users', users: [String(u.bob._id)] });
  await emails.wfhDay(await requests.removeWfh({ id: one._id, actor: u.boss, reason: 'Plans changed', now: NOW }), { removed: true });
  assert.deepEqual(mail.sent.map((m) => [m.to, /no longer/.test(m.subject)]), [['bob@x.com', true]]);
});

test('a failing email never fails the request, and one bad address does not stop the rest', async () => {
  await H.setPolicyRow({ startDate: todayKey() });
  mail.fail = (m) => m.to === 'boss@x.com';
  const r = await app.api('POST', '/attendance/requests', u.ann, { type: 'correction', date: todayKey(), checkInAt: '00:00', reason: REASON });
  assert.equal(r.status, 201);
  for (let i = 0; i < 40 && !mail.sent.length; i += 1) await new Promise((res) => { setTimeout(res, 25); });
  assert.deepEqual(mail.sent.map((m) => m.to), ['manager@x.com']);
});

test('removing an old Saturday declaration sends no "work as usual" email', async () => {
  let date = addDays(todayKey(), 7);
  while (weekdayOf(date) !== 6 || !isWorkingDay(date)) date = addDays(date, 1);
  const row = await WfhDeclaration.create({ date, scope: 'all', reason: 'Declared before Saturdays were WFH', createdBy: u.boss._id });
  const res = await app.api('DELETE', `/attendance/wfh-days/${row._id}`, u.boss, { reason: 'Not needed any more' });
  assert.equal(res.status, 200);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(mail.sent.length, 0);
});

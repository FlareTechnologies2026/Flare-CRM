// Attendance with leave, and the Team view: which leave counts, who is listed, what a manager can see. In-memory MongoDB.
// Run with: npm test
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./attendanceHttp');

const { AttendanceDay, Leave, User } = H;
const service = require('../services/attendance');
const { todayKey, addDays, weekdayOf } = require('../utils/istDate');

let app;
let u;
// On a Saturday everyone works from home, so tests that punch "today" on the real clock run as if two days later
beforeEach(() => { if (weekdayOf(todayKey()) === 6) mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 86400000 }); });
afterEach(() => mock.timers.reset());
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
    manager: await H.mkUser('manager@x.com', { permissions: ['attendance.view', 'attendance.manage'] })
  };
});

const DAY = '2027-02-08'; // a Monday
const ist = (date, time) => new Date(`${date}T${time}+05:30`);
const at = (meters) => ({ ...H.north(meters), accuracy: 20 });
const work = async (user, date, inTime, outTime, location = at(10)) => {
  await service.checkIn({ user, location, now: ist(date, inTime) });
  if (outTime) await service.checkOut({ user, location: at(10), now: ist(date, outTime) });
};
const team = async (date, now = ist('2027-02-20', '12:00:00')) => {
  const t = await service.getTeamDay({ date, now });
  return { ...t, of: (user) => t.people.find((p) => String(p.user._id) === String(user._id)) };
};
const words = (p) => p && [p.status, ...p.tags].join(' ');
const monthOf = async (user, now = ist('2027-02-20', '12:00:00')) => {
  const m = await service.getMonth({ user, month: '2027-02', now });
  return { totals: m.totals, on: (date) => words(m.days.find((d) => d.date === date)) };
};

// ---- leave ------------------------------------------------------------------------------------------------------

test('only approved, undeleted leave counts; every other leave leaves the day absent', async () => {
  for (const status of ['Pending', 'Rejected', 'Expired', 'Cancelled']) await H.addLeave(u.ann, DAY, DAY, { status });
  await H.addLeave(u.ann, DAY, DAY, { isActive: false });
  await H.addLeave(u.bob, DAY, DAY); // someone else's
  assert.equal((await monthOf(u.ann)).on(DAY), 'absent');
  await H.addLeave(u.ann, DAY, DAY);
  assert.equal((await monthOf(u.ann)).on(DAY), 'on_leave');
  // Cancelling it later changes the day back, because nothing is stored
  await Leave.updateMany({ user: u.ann._id, status: 'Approved' }, { $set: { status: 'Cancelled' } });
  assert.equal((await monthOf(u.ann)).on(DAY), 'absent');
});

test('leave covers its first and last day, not the days around it, nor a Sunday inside it', async () => {
  await H.addLeave(u.ann, '2027-02-12', '2027-02-16'); // Friday to Tuesday
  const m = await monthOf(u.ann);
  assert.deepEqual(['2027-02-11', '2027-02-12', '2027-02-13', '2027-02-14', '2027-02-15', '2027-02-16', '2027-02-17'].map(m.on),
    ['absent', 'on_leave', 'on_leave', 'day_off', 'on_leave', 'on_leave', 'absent']);
  assert.equal(m.totals.onLeave, 4);
});

test('leave that runs over a month end is found from both months', async () => {
  await H.addLeave(u.ann, '2027-01-30', '2027-03-02');
  const m = await monthOf(u.ann);
  assert.deepEqual([m.on('2027-02-01'), m.on('2027-02-27'), m.totals.absent], ['on_leave', 'on_leave', 0]);
  const march = await service.getMonth({ user: u.ann, month: '2027-03', now: ist('2027-03-10', '12:00:00') });
  assert.deepEqual(march.days.slice(0, 3).map((d) => d.status), ['on_leave', 'on_leave', 'absent']);
});

test('someone on leave can still check in; the day stays leave, is tagged, and keeps its hours', async () => {
  await H.addLeave(u.ann, DAY, DAY);
  const before = await service.getToday({ user: u.ann, now: ist(DAY, '10:00:00') });
  assert.deepEqual([before.status, before.next], ['on_leave', 'check_in']);
  await work(u.ann, DAY, '11:00:00', '13:00:00', at(1200));
  const today = await service.getToday({ user: u.ann, now: ist(DAY, '14:00:00') });
  assert.deepEqual([words(today), today.minutes], ['on_leave worked_on_leave unverified', 120]); // never late or early
  const m = await monthOf(u.ann);
  assert.deepEqual([m.totals.present, m.totals.onLeave, m.totals.late, m.totals.minutes], [0, 1, 0, 120]);
});

// ---- the team view ----------------------------------------------------------------------------------------------

test('the team view shows each person\'s status for the day', async () => {
  const gone = await H.mkUser('gone@x.com', { permissions: H.EMPLOYEE });
  const away = await H.mkUser('away@x.com', { permissions: H.EMPLOYEE });
  await H.addLeave(away, DAY, DAY);
  await work(u.ann, DAY, '09:30:00', '18:30:00');
  await work(u.bob, DAY, '10:00:00', null, at(1200));
  await work(u.rem, DAY, '09:40:00', '18:00:00', null);
  const t = await team(DAY);
  assert.deepEqual([u.ann, u.bob, u.rem, gone, away].map((x) => words(t.of(x))),
    ['present', 'present late missed_check_out unverified', 'present left_early', 'absent', 'on_leave']);
  assert.deepEqual([t.of(u.ann).minutes, t.of(u.bob).minutes, t.of(u.rem).mode, t.of(gone).mode], [540, 540, 'remote', null]);
  assert.deepEqual([u.ann, u.bob, gone, away].map((x) => t.of(x).autoCheckOut), [false, true, false, false]);

  // During the day nobody is absent yet
  const during = await team(DAY, ist(DAY, '12:00:00'));
  assert.deepEqual([words(during.of(gone)), during.of(gone).mode, words(during.of(u.bob))], ['not_checked_in_yet', 'office', 'present late unverified']);
});

test('the team view and the person\'s own month always agree', async () => {
  await H.addLeave(u.bob, '2027-02-09', '2027-02-10');
  await work(u.ann, DAY, '10:00:00', '18:00:00');
  await work(u.bob, '2027-02-10', '10:00:00', '12:00:00');
  await work(u.ann, '2027-02-14', '10:00:00', '12:00:00'); // a Sunday
  for (const user of [u.ann, u.bob]) {
    const m = await monthOf(user);
    for (let date = '2027-02-01'; date <= '2027-02-28'; date = addDays(date, 1)) assert.equal(words((await team(date)).of(user)), m.on(date), date);
  }
});

test('who is listed: active people who can check in, and anyone who did', async () => {
  const bot = await H.mkUser('bot@x.com', { permissions: H.EMPLOYEE, isServiceAccount: true });
  const left = await H.mkUser('left@x.com', { permissions: H.EMPLOYEE });
  const idle = await H.mkUser('idle@x.com', { permissions: H.EMPLOYEE, isActive: false });
  await work(left, DAY, '09:30:00', '18:30:00');
  await User.updateOne({ _id: left._id }, { $set: { isActive: false } });
  const ids = (t) => t.people.map((p) => String(p.user._id)).sort();
  const t = await team(DAY);
  assert.deepEqual(ids(t), [u.ann, u.bob, u.rem, left].map((x) => String(x._id)).sort());
  assert.deepEqual([t.of(left).user.isActive, t.of(bot), t.of(idle)], [false, undefined, undefined]);
  assert.equal(t.cannotCheckIn, 1); // the manager, who holds view and manage only
  // A superadmin is never shown as absent, but is listed on a day they checked in
  await work(u.boss, '2027-02-09', '09:30:00', '18:30:00');
  assert.deepEqual(ids(await team('2027-02-09')), [u.ann, u.bob, u.rem, u.boss].map((x) => String(x._id)).sort());
});

test('a manager sees results and notes, never coordinates, emails or the kind of leave', async () => {
  await H.setPolicyRow({ startDate: todayKey() });
  await H.addLeave(u.bob, todayKey(), todayKey(), { reason: 'a private reason', category: 'sick' });
  await app.api('POST', '/attendance/check-in', u.ann, { ...at(1200), note: 'Client visit' });
  const res = await app.api('GET', '/attendance/team', u.manager);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.date, todayKey());
  const ann = res.body.data.people.find((p) => p.user._id === String(u.ann._id));
  assert.deepEqual([ann.checkIn.flags, ann.checkIn.distanceMeters, ann.checkIn.note], [['OUTSIDE_GEOFENCE'], 1200, 'Client visit']);
  assert.doesNotMatch(JSON.stringify(res.body), /"lat"|"lng"|"accuracy"|12\.9\d{3}|77\.5|@x\.com|private|sick|password|history/);
});

test('the team view needs attendance.manage, checks the date, and is off while the feature is off', async () => {
  const get = (who, query = '') => app.api('GET', `/attendance/team${query}`, who);
  assert.equal((await get(u.ann)).status, 403); // view and mark are not enough
  for (const bad of ['2027-02-30', '2027-2-8', 'today']) assert.equal((await get(u.manager, `?date=${bad}`)).status, 400, bad);
  assert.equal((await get(u.manager, '?date=2027-02-08')).body.data.date, '2027-02-08');
  await H.AttendancePolicy.updateOne({ _id: 'default' }, { $unset: { startDate: 1 } });
  assert.deepEqual((await get(u.manager)).body.data, { enabled: false });
});

test('another day: before the start nobody is tracked; ahead, planned leave shows', async () => {
  await H.addLeave(u.bob, '2027-02-23', '2027-02-23');
  const ahead = await team('2027-02-23');
  assert.deepEqual([words(ahead.of(u.ann)), words(ahead.of(u.bob))], ['upcoming', 'on_leave']);
  assert.deepEqual([...new Set((await team('2027-01-29')).people.map(words))], ['not_tracked']);
  assert.equal(await AttendanceDay.countDocuments(), 0); // reading writes nothing
});

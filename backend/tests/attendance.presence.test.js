// Live status: which status wins, who is listed, who may see and set it, and what the response must never contain.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./attendanceHttp');

const Meeting = require('../models/Meeting');
const service = require('../services/attendance');
const presence = require('../services/attendancePresence');
const { todayKey, addDays } = require('../utils/istDate');

const { AttendanceDay, AuditLog, User } = H;

let app;
let u;
before(async () => { app = await H.start(); });
after(async () => { await app.stop(); });
beforeEach(() => H.onWorkingDay(mock));
afterEach(() => mock.timers.reset());
beforeEach(async () => {
  await H.reset();
  await Meeting.deleteMany({});
  await H.setPolicyRow({ startDate: '2026-01-01' });
  u = {
    ann: await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE, firstName: 'Ann' }),
    bob: await H.mkUser('bob@x.com', { permissions: H.EMPLOYEE, firstName: 'Bob' })
  };
});

const DAY = '2027-02-08'; // a Monday
const ist = (time, date = DAY) => new Date(`${date}T${time}+05:30`);
const at = { ...H.north(10), accuracy: 20 };
const checkIn = (user, now = ist('09:00:00')) => service.checkIn({ user, location: at, now });
const checkOut = (user, now = ist('18:00:00')) => service.checkOut({ user, location: at, now });
const set = (user, status, now) => presence.setStatus({ user, status, now });
const live = (viewer, now) => presence.getLive({ user: viewer, now });
const of = async (user, now) => {
  const row = (await live(u.ann, now)).people.find((p) => String(p.user._id) === String(user._id));
  return row && `${row.status}/${row.source}`;
};
const meet = (user, from, to, over = {}) => Meeting.create({
  title: 'Secret board review', date: ist('00:00:00'), startTime: ist(from), endTime: ist(to), timezone: 'Asia/Kolkata', createdBy: u.bob._id,
  internalParticipants: [{ user: user._id, name: 'x', email: user.email }], ...over
});

// ---- precedence ---------------------------------------------------------------------------------------------------

test('not checked in or checked out wins over a chosen status and a meeting', async () => {
  await meet(u.ann, '08:00:00', '20:00:00');
  assert.equal(await of(u.ann, ist('10:00:00')), 'not_checked_in/auto');
  await checkIn(u.ann);
  await set(u.ann, 'away', ist('09:30:00'));
  await checkOut(u.ann, ist('11:00:00'));
  assert.equal(await of(u.ann, ist('12:00:00')), 'checked_out/auto');
});

test('a chosen status other than available wins over a meeting', async () => {
  await checkIn(u.ann);
  await meet(u.ann, '10:00:00', '11:00:00');
  for (const status of ['away', 'on_call', 'in_meeting', 'do_not_disturb']) {
    await set(u.ann, status, ist('10:05:00'));
    assert.equal(await of(u.ann, ist('10:30:00')), `${status}/manual`);
  }
});

test('a meeting shows while it runs; available chosen during it overrides it, but not the next one', async () => {
  await checkIn(u.ann);
  await meet(u.ann, '10:00:00', '11:00:00');
  assert.equal(await of(u.ann, ist('09:59:59')), 'available/auto');
  assert.equal(await of(u.ann, ist('10:00:00')), 'in_meeting/calendar');
  assert.equal(await of(u.ann, ist('11:00:00')), 'available/auto'); // the end is not part of the meeting

  await set(u.ann, 'available', ist('09:30:00')); // chosen before the meeting: the meeting still counts
  assert.equal(await of(u.ann, ist('10:30:00')), 'in_meeting/calendar');
  await set(u.ann, 'available', ist('10:00:00'));
  assert.equal(await of(u.ann, ist('10:30:00')), 'available/manual');

  await meet(u.ann, '10:45:00', '12:00:00'); // overlaps the first, starts after the choice
  assert.equal(await of(u.ann, ist('10:50:00')), 'in_meeting/calendar');
});

test('cancelled and other people\'s meetings do not count; organising one does', async () => {
  await checkIn(u.ann);
  await meet(u.ann, '10:00:00', '11:00:00', { status: 'cancelled' });
  await meet(u.bob, '10:00:00', '11:00:00');
  assert.equal(await of(u.ann, ist('10:30:00')), 'available/auto');
  await meet(u.bob, '10:00:00', '11:00:00', { createdBy: u.ann._id });
  assert.equal(await of(u.ann, ist('10:30:00')), 'in_meeting/calendar');
});

test('yesterday\'s open day and status do not carry over', async () => {
  await checkIn(u.ann);
  await set(u.ann, 'away', ist('10:00:00'));
  assert.equal(await of(u.ann, ist('00:00:00', addDays(DAY, 1))), 'not_checked_in/auto');
});

test('only the latest status is kept', async () => {
  await checkIn(u.ann);
  await set(u.ann, 'away', ist('10:00:00'));
  await set(u.ann, 'on_call', ist('11:00:00'));
  const record = await AttendanceDay.findOne({ user: u.ann._id }).lean();
  assert.deepEqual([record.presence.status, record.presence.since.toISOString()], ['on_call', ist('11:00:00').toISOString()]);
  assert.deepEqual(record.history.map((h) => h.action), ['checked_in']);
});

// ---- who is listed, and what they see -----------------------------------------------------------------------------

test('lists active people who can mark, plus anyone checked in; never service accounts or deactivated people', async () => {
  const boss = await H.mkUser('boss@x.com', { role: 'superadmin', firstName: 'Zed' });
  const viewer = await H.mkUser('viewer@x.com', { permissions: H.VIEWER, firstName: 'Vic' });
  const gone = await H.mkUser('gone@x.com', { permissions: H.EMPLOYEE, firstName: 'Gone' });
  const bot = await H.mkUser('bot@x.com', { permissions: H.EMPLOYEE, firstName: 'Bot', isServiceAccount: true });
  await checkIn(gone);
  await checkIn(bot);
  await User.updateOne({ _id: gone._id }, { isActive: false });
  const names = async () => (await live(viewer, ist('10:00:00'))).people.map((p) => p.user.firstName);
  assert.deepEqual(await names(), ['Ann', 'Bob']);
  await checkIn(boss);
  await checkIn(viewer); // checked in, though the grant was taken away since
  assert.deepEqual(await names(), ['Ann', 'Bob', 'Vic', 'Zed']);
});

test('without attendance.manage: a name and a status, never check-in times, places, leave details or meeting titles', async () => {
  await H.addLeave(u.bob, DAY, DAY);
  await checkIn(u.ann);
  await set(u.ann, 'available', ist('09:10:00'));
  await meet(u.ann, '10:00:00', '11:00:00', { createdBy: u.ann._id });
  const data = await live(u.bob, ist('10:30:00'));
  assert.deepEqual(Object.keys(data).sort(), ['enabled', 'me', 'people']);
  assert.deepEqual(Object.keys(data.me).sort(), ['canSet', 'source', 'status', 'wfh']);
  for (const p of data.people) {
    assert.deepEqual(Object.keys(p).filter((k) => k !== 'until').sort(), ['source', 'status', 'user', 'wfh']);
    for (const key of Object.keys(p.user)) assert.ok(['_id', 'firstName', 'lastName', 'jobRole', 'avatar'].includes(key), key);
  }
  assert.doesNotMatch(JSON.stringify(data), /Secret board|category|reason|12\.97|77\.59|checkInAt|distance|since|mode|email|@x\.com/i);
});

test('canSet is true only while checked in and allowed to mark', async () => {
  const canSet = async (user, now) => (await live(user, now)).me.canSet;
  assert.equal(await canSet(u.ann, ist('08:00:00')), false);
  await checkIn(u.ann);
  assert.equal(await canSet(u.ann, ist('10:00:00')), true);
  assert.equal(await canSet({ _id: u.ann._id, permissions: H.VIEWER }, ist('10:00:00')), false);
  await checkOut(u.ann);
  assert.equal(await canSet(u.ann, ist('19:00:00')), false);
});

test('off or not yet started: nothing can be set', async () => {
  const off = (e) => e.statusCode === 403 && e.errorCode === 'ATTENDANCE_OFF';
  await H.setPolicyRow({ startDate: '2027-03-01' });
  await assert.rejects(set(u.ann, 'away', ist('10:00:00')), off);
  await H.reset();
  await assert.rejects(set(u.ann, 'away', ist('10:00:00')), off);
  assert.deepEqual(await live(u.ann, ist('10:00:00')), { enabled: false, me: { status: 'not_checked_in', source: 'auto', canSet: false }, people: [] });
});

test('a note and an end time are shown, the status ends at that time, and it can be cleared', async () => {
  await checkIn(u.ann);
  await presence.setStatus({ user: u.ann, status: 'away', until: ist('11:00:00'), note: 'Lunch', now: ist('10:00:00') });
  const row = async (now) => (await live(u.bob, now)).people.find((p) => String(p.user._id) === String(u.ann._id));
  const during = await row(ist('10:30:00'));
  assert.deepEqual([during.status, during.note, during.until], ['away', 'Lunch', ist('11:00:00')]);
  const ended = await row(ist('11:00:00'));
  assert.deepEqual([ended.status, ended.note], ['available', undefined]);
  await assert.rejects(presence.setStatus({ user: u.ann, status: 'away', until: ist('09:00:00'), now: ist('10:00:00') }), { statusCode: 400 });
  await set(u.ann, 'on_call', ist('12:00:00'));
  await presence.clearStatus({ user: u.ann, now: ist('12:05:00') });
  assert.equal(await of(u.ann, ist('12:10:00')), 'available/auto');
});

test('from 6:30 PM nothing can be set; leave shows as leave; a manager also sees check-in times', async () => {
  await checkIn(u.ann);
  await H.addLeave(u.bob, DAY, DAY);
  await assert.rejects(set(u.ann, 'away', ist('18:30:00')), { statusCode: 409, errorCode: 'DAY_ENDED' });
  assert.equal(await of(u.ann, ist('18:30:00')), 'checked_out/auto');
  assert.equal(await of(u.bob, ist('10:00:00')), 'on_leave/auto');
  const manager = await H.mkUser('manager@x.com', { permissions: ['attendance.view', 'attendance.manage'] });
  const ann = (await live(manager, ist('10:00:00'))).people.find((p) => String(p.user._id) === String(u.ann._id));
  assert.deepEqual(ann.checkInAt, ist('09:00:00'));
});

// ---- HTTP ---------------------------------------------------------------------------------------------------------

test('HTTP: view to see, mark to set, service accounts refused, bad input refused', async () => {
  const viewer = await H.mkUser('viewer@x.com', { permissions: H.VIEWER });
  const marker = await H.mkUser('marker@x.com', { permissions: ['attendance.mark'] });
  const nobody = await H.mkUser('nobody@x.com', { permissions: ['leads.view'] });
  const bot = await H.mkUser('bot@x.com', { permissions: H.EMPLOYEE, isServiceAccount: true });
  const get = (user) => app.api('GET', '/attendance/live', user);
  const put = (user, body) => app.api('PUT', '/attendance/status', user, body);

  assert.deepEqual([(await get(null)).status, (await get(nobody)).status, (await get(marker)).status, (await get(bot)).status], [401, 403, 403, 403]);
  assert.equal((await get(viewer)).status, 200);
  assert.deepEqual([(await put(null, { status: 'away' })).status, (await put(viewer, { status: 'away' })).status, (await put(bot, { status: 'away' })).status], [401, 403, 403]);
  for (const body of [{}, { status: 'checked_out' }, { status: 'busy' }, { status: ['away'] }]) assert.equal((await put(u.ann, body)).status, 400, JSON.stringify(body));

  const early = await put(u.ann, { status: 'away' });
  assert.deepEqual([early.status, early.body.code], [409, 'NOT_CHECKED_IN']);

  await checkIn(u.ann, new Date());
  await checkIn(u.bob, new Date());
  const ok = await put(u.ann, { status: 'do_not_disturb', user: String(u.bob._id), since: '2000-01-01' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.data.me, { status: 'do_not_disturb', source: 'manual', canSet: true, wfh: false });
  assert.ok(ok.body.data.people.length >= 2);
  const records = await AttendanceDay.find({ date: todayKey() }).lean();
  const stored = (user) => records.find((r) => String(r.user) === String(user._id)).presence;
  assert.equal(stored(u.bob), undefined); // the body cannot name someone else
  assert.ok(stored(u.ann).since.getFullYear() > 2000); // nor choose the time
  assert.equal(await AuditLog.countDocuments(), 0); // no trail of statuses

  await checkIn(marker, new Date());
  const own = await put(marker, { status: 'away' });
  assert.deepEqual([own.status, own.body.data.me.status, own.body.data.people], [200, 'away', []]); // no team list without view

  await checkOut(u.ann, new Date());
  assert.equal((await put(u.ann, { status: 'available' })).status, 409);
});

test('HTTP: status changes are limited per person', async () => {
  await checkIn(u.bob, new Date());
  const statuses = [];
  for (let i = 0; i < 11; i += 1) statuses.push((await app.api('PUT', '/attendance/status', u.bob, { status: 'away' })).status);
  assert.deepEqual([statuses.filter((s) => s === 200).length, statuses.at(-1)], [10, 429]);
});

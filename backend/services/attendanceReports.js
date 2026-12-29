// The attendance report for a month or a range of dates (screen and CSV) and the list of unverified punches, for people who manage attendance.
// Days come from loadDays in services/attendance.js, so a report can never disagree with My month or the Team view.
// Nothing here holds coordinates. Importing this file has no side effects.
const AttendanceDay = require('../models/AttendanceDay');
const User = require('../models/User');
const { fail, getPolicy, loadDays, listPeople, monthBounds, newTotals, addToTotals, presentPerson, teamPunch } = require('./attendance');
const { loadWfh } = require('./attendanceWfh');
const { todayKey, monthKeyOf, addDays } = require('../utils/istDate');

const FLAGS_PAGE_SIZE = 50;

// One row of totals per person, for `from` to `to` when given, otherwise for a month (this one by default). `month` is null
// for a range. With `user`, only that person, and their days too.
async function getReport({ month, from, to, user: wanted, now = new Date() }) {
  const policy = await getPolicy();
  if (!policy.startDate) return { enabled: false };
  const today = todayKey(now);
  const key = from ? null : month || monthKeyOf(today);
  const { first, last } = from ? { first: from, last: to } : monthBounds(key);
  if (from && to > today) throw fail('The end date cannot be in the future.', 400, 'FUTURE_DATE');
  const all = await listPeople({ from: first, to: last });
  const users = wanted ? all.filter((u) => String(u._id) === wanted) : all;
  if (wanted && !users.length) throw fail(`This person has no attendance in that ${key ? 'month' : 'period'}.`, 404);

  const dayOf = await loadDays({ users, from: first, to: last, policy, now });
  const people = users.map((user) => {
    const days = [];
    for (let date = first; date <= last; date = addDays(date, 1)) days.push({ date, ...dayOf(user, date) });
    // When someone left is not recorded, so a deactivated person is counted up to the last day they checked in. Otherwise
    // every day after they left would count as absent.
    const until = user.isActive ? last : days.filter((d) => d.record).map((d) => d.date).pop();
    const counted = days.filter((d) => d.date <= until);
    const totals = newTotals();
    counted.forEach((d) => addToTotals(totals, d));
    return {
      user: presentPerson(user),
      workMode: user.workMode || 'office',
      totals,
      ...(wanted ? {
        days: counted.map(({ record, wfh, ...d }) => ({
          ...d, mode: record ? record.mode : null, checkIn: teamPunch(record && record.checkIn), checkOut: teamPunch(record && record.checkOut)
        }))
      } : {})
    };
  });
  return { enabled: true, month: key, from: first, to: last, today, startDate: policy.startDate, people };
}

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheets run cells that start with these as formulas
  return `"${s.replace(/"/g, '""')}"`;
};

const COLUMNS = [
  ['Person', (p) => `${p.user.firstName || ''} ${p.user.lastName || ''}`.trim()],
  ['Active', (p) => (p.user.isActive ? 'Yes' : 'No')],
  ['Work mode', (p) => (p.workMode === 'remote' ? 'Remote' : 'Office')],
  ['Days present', (p) => p.totals.present],
  ['Of which WFH', (p) => p.totals.wfh],
  ['Late', (p) => p.totals.late],
  ['Left early', (p) => p.totals.leftEarly],
  ['Auto check-outs', (p) => p.totals.autoCheckedOut],
  ['Absent', (p) => p.totals.absent],
  ['On leave', (p) => p.totals.onLeave],
  ['Unverified days', (p) => p.totals.unverified],
  ['Hours worked', (p) => (p.totals.minutes / 60).toFixed(2)], // decimal hours, so a spreadsheet can add them up
  ['Extra time (not counted)', (p) => (p.totals.extraMinutes / 60).toFixed(2)]
];

function reportCsv(report) {
  const [heading, period] = report.month ? ['Month', report.month] : ['Period', `${report.from} to ${report.to}`];
  const rows = [
    [heading, ...COLUMNS.map(([label]) => label)],
    ...report.people.map((p) => [period, ...COLUMNS.map(([, value]) => value(p))])
  ];
  return `${rows.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

// Punches that could not be verified, newest day first. A day that is WFH is left out, as everywhere else: where the person
// was is not in question then.
async function getFlags({ from, to, page = 1, now = new Date() }) {
  const policy = await getPolicy();
  if (!policy.startDate) return { enabled: false };
  const last = to || todayKey(now);
  const first = from || addDays(last, -30);
  const rows = await AttendanceDay.find({
    date: { $gte: first, $lte: last }, $or: [{ 'checkIn.verified': false }, { 'checkOut.verified': false }]
  }).sort({ date: -1, _id: 1 }).lean();
  const isWfh = rows.length ? await loadWfh({ userIds: [...new Set(rows.map((r) => String(r.user)))], from: first, to: last }) : null;
  const flagged = rows.filter((r) => !isWfh(r.user, r.date)).flatMap((r) => ['checkIn', 'checkOut']
    .filter((kind) => r[kind] && r[kind].verified === false)
    .map((kind) => ({ id: `${r._id}-${kind}`, userId: r.user, date: r.date, kind, mode: r.mode, punch: teamPunch(r[kind]) })));

  const shown = flagged.slice((page - 1) * FLAGS_PAGE_SIZE, page * FLAGS_PAGE_SIZE);
  const users = await User.find({ _id: { $in: shown.map((f) => f.userId) } }).select('firstName lastName jobRole avatar isActive').lean();
  const userOf = new Map(users.map((u) => [String(u._id), presentPerson(u)]));
  return {
    enabled: true, from: first, to: last,
    flags: shown.map(({ userId, ...f }) => ({ ...f, user: userOf.get(String(userId)) || null })),
    pagination: { page, limit: FLAGS_PAGE_SIZE, total: flagged.length, pages: Math.max(1, Math.ceil(flagged.length / FLAGS_PAGE_SIZE)) }
  };
}

module.exports = { getReport, reportCsv, getFlags };

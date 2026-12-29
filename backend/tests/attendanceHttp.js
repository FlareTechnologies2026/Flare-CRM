// Shared helpers for the Attendance tests (not a test file itself): in-memory database and a mini app with the real routes.
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { mongoose, mkUser } = require('./kpiFixtures');

const AttendanceDay = require('../models/AttendanceDay');
const AttendancePolicy = require('../models/AttendancePolicy');
const AttendanceRequest = require('../models/AttendanceRequest');
const WfhDeclaration = require('../models/WfhDeclaration');
const emails = require('../services/attendanceEmails');
const AuditLog = require('../models/AuditLog');
const Leave = require('../models/Leave');
const User = require('../models/User');
const { keyToStoredDate, todayKey, addDays, weekdayOf } = require('../utils/istDate');
const { isWorkingDay } = require('../utils/leaveDays');

// Freezes the real clock on the next ordinary working day (not a Saturday), so a test that punches "now" never lands on a
// day off or after the working day has ended
const onWorkingDay = (mock, time = '10:00:00') => {
  mock.timers.reset();
  let date = todayKey();
  while (!isWorkingDay(date) || weekdayOf(date) === 6) date = addDays(date, 1);
  mock.timers.enable({ apis: ['Date'], now: Date.parse(`${date}T${time}+05:30`) });
};

// A record written directly, for days a check-in is no longer accepted on (a day off or leave)
const oldRecord = (user, date, from, to) => {
  const punch = (time) => ({ at: new Date(`${date}T${time}+05:30`), verified: true, flags: [] });
  return AttendanceDay.create({ user: user._id, date, mode: 'office', checkIn: punch(from), ...(to ? { checkOut: punch(to) } : {}) });
};

// No test can send a real email: every message is recorded here instead. `fail` says which ones should fail.
const mail = { sent: [], fail: null };
emails.deps.send = async (m) => {
  if (mail.fail && mail.fail(m)) return { success: false, error: 'refused' };
  mail.sent.push(m);
  return { success: true };
};

const VIEWER = ['attendance.view'];
const EMPLOYEE = [...VIEWER, 'attendance.mark'];
const OFFICE = { name: 'Test office', lat: 12.9716, lng: 77.5946 };

// A point `meters` north of another one
const north = (meters, from = OFFICE) => ({ lat: from.lat + (meters / 6371000) * (180 / Math.PI), lng: from.lng });

async function start() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([AttendanceDay.init(), AttendancePolicy.init(), AttendanceRequest.init(), WfhDeclaration.init(), User.init()]);
  const express = require('express');
  const app = express();
  app.set('trust proxy', 1); // as in server.js, so a test can choose its IP address
  app.use(express.json());
  app.use('/api/attendance', require('../routes/attendance'));
  app.use('/api/users', require('../routes/users'));
  app.use('/api/cron', require('../routes/cron'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { algorithm: 'HS256' });
  const api = async (method, url, user, body, headers = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(user ? { authorization: `Bearer ${token(user)}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* a file, not JSON */ }
    return { status: res.status, body: parsed, text, headers: res.headers };
  };
  const stop = async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); };
  return { api, stop };
}

// In-memory database only (see start above)
const reset = () => { mail.sent.length = 0; mail.fail = null; return Promise.all([AttendanceRequest.deleteMany({}), WfhDeclaration.deleteMany({}), AttendanceDay.deleteMany({}), AttendancePolicy.deleteMany({}), AuditLog.deleteMany({}), Leave.deleteMany({}), User.deleteMany({})]); };
// Writes the policy straight to the database, so a test can start in the middle of a period
const setPolicyRow = (over = {}) => AttendancePolicy.updateOne({ _id: 'default' }, { $set: { startDate: '2026-01-01', office: OFFICE, ...over } }, { upsert: true });
// Approved leave, unless `over` says otherwise
const addLeave = (user, from, to, over = {}) => Leave.create({
  user: user._id, leaveType: 'longer', startDate: keyToStoredDate(from), endDate: keyToStoredDate(to), days: 1, reason: 'Test leave', status: 'Approved', ...over
});

module.exports = { onWorkingDay, oldRecord, start, reset, setPolicyRow, addLeave, mkUser, mongoose, north, OFFICE, VIEWER, EMPLOYEE, AttendanceDay, AttendancePolicy, AttendanceRequest, WfhDeclaration, AuditLog, Leave, User, mail };

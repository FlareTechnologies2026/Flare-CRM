// Shared helpers for the Leaves tests (not a test file itself): in-memory database, a mini app with the real leave and cron
// routes, a request helper and builders. Email is mocked: nothing is sent. Dates are far in the future so the real clock never matters.
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser } = fx;
const Leave = require('../models/Leave');
const LeaveNotification = require('../models/LeaveNotification');
const LeavePolicy = require('../models/LeavePolicy');
const LeaveLedger = require('../models/LeaveLedger');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const leaveNotifications = require('../services/leaveNotifications');
const { addDays, weekdayOf, keyToStoredDate } = require('../utils/istDate');

const EMPLOYEE = ['leaves.view', 'leaves.create'];
const REVIEWER = [...EMPLOYEE, 'leaves.manage'];
const OVERRIDER = [...REVIEWER, 'leaves.override'];
const CRON_SECRET = 'c'.repeat(32);

// The first Monday of a month ('2099-03'), so ranges built from it have a known number of working days.
function firstMonday(month) {
  let key = `${month}-01`;
  while (weekdayOf(key) !== 1) key = addDays(key, 1);
  return key;
}

async function start() {
  process.env.CRON_SECRET = CRON_SECRET;
  process.env.FRONTEND_URL = 'https://crm.example.test';
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Leave.init(), LeaveNotification.init(), LeavePolicy.init(), LeaveLedger.init()]);
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/leaves', require('../routes/leaves'));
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
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  // multipart upload (FormData) and raw downloads, for the document tests
  const auth = (u) => (u ? { authorization: `Bearer ${token(u)}` } : {});
  const form = async (method, url, user, fd) => {
    const res = await fetch(base + url, { method, headers: auth(user), body: fd });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const raw = async (method, url, user) => {
    const res = await fetch(base + url, { method, headers: auth(user) });
    return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
  };
  const stop = async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); };
  return { api, form, raw, stop };
}

// Replaces the mail sender with one that records every message (and can be told to fail). Returns { sent, failWith }.
function mockMail() {
  const mail = { sent: [], failWith: null };
  leaveNotifications.deps.send = async (m) => {
    if (mail.failWith) return { success: false, error: mail.failWith };
    mail.sent.push(m);
    return { success: true };
  };
  return mail;
}

// Waits until every queued background email has been attempted.
async function settle(ms = 150) {
  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, ms / 4));
    if (!(await LeaveNotification.exists({ status: { $in: ['pending', 'sending'] } }))) break;
  }
}

const reset = () => Promise.all([Leave.deleteMany({}), LeaveLedger.deleteMany({}), LeaveNotification.deleteMany({}), LeavePolicy.deleteMany({}), AuditLog.deleteMany({}), User.deleteMany({})]);

// A leave written straight to the database, in the shape the code has always stored (no history, no monthDays).
const legacyLeave = (user, startKey, endKey, over = {}) => Leave.collection.insertOne({
  user: user._id, leaveType: 'monthly_paid', startDate: keyToStoredDate(startKey), endDate: keyToStoredDate(endKey),
  days: 1, reason: 'legacy', status: 'Approved', isActive: true, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'), ...over
});

module.exports = { start, mockMail, settle, reset, legacyLeave, firstMonday, mkUser, mongoose, EMPLOYEE, REVIEWER, OVERRIDER, CRON_SECRET, addDays };

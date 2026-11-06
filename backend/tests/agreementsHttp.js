// Shared helpers for the Agreements tests (not a test file itself): in-memory database, a mini app with the real
// agreements routes and the same body parsing and request sanitising as server.js, a request helper and builders.
// All names, numbers and addresses below are made up.
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser } = fx;
const Agreement = require('../models/Agreement');
const AgreementCounter = require('../models/AgreementCounter');
const CompanyProfile = require('../models/CompanyProfile');
const StoredFile = require('../models/StoredFile');
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');

const VIEWER = ['agreements.view'];
const CREATOR = ['agreements.view', 'agreements.create'];
const DELETER = ['agreements.view', 'agreements.delete'];

const PROFILE = {
  legalName: 'Example Holdings Private Limited',
  brandName: 'Example Brand',
  cin: 'U12345DL2020PTC123456',
  registeredOffice: '1 Test Street, Test Nagar, New Delhi, Delhi - 110001',
  letterheadLocation: 'Testville, India',
  website: 'example.test',
  founderName: 'Test Founder',
  founderDesignation: 'Founder & CEO',
  referencePrefix: 'EX',
  noticesEmail: 'notices@example.test'
};

const body = (over = {}) => {
  const b = {
    vendor: { name: 'Acme Widgets Pvt Ltd', type: 'company', address: { line1: '12 Market Road', city: 'Pune', state: 'Maharashtra', pin: '411001' }, contactPerson: 'Asha Rao', email: 'asha@acme.test', phone: '+91 98765 43210', pan: 'ABCDE1234F', gstRegistered: true, gstin: '27ABCDE1234F1Z5', registrationNo: 'U12345MH2015PTC123456', signatoryName: 'Asha Rao', signatoryDesignation: 'Director' },
    agreement: { engagementType: 'services', effectiveDate: '2026-12-01', termType: 'fixed', durationMonths: 12, placeOfExecution: 'New Delhi' },
    scope: { scope: 'Design and build a marketing website.', deliverables: [{ description: 'Wireframes', dueDate: '2026-12-15' }, { description: 'Final site', dueDate: '2027-02-01' }] },
    payment: { structure: 'one-time', oneTime: { amount: '125000', timingType: 'days', days: 30, from: 'acceptance' }, gstTreatment: 'exclusive' }
  };
  for (const [k, v] of Object.entries(over)) b[k] = { ...b[k], ...v };
  return b;
};

async function start() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Agreement.init(), AgreementCounter.init(), CompanyProfile.init(), StoredFile.init(), User.init()]);
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', require('../middleware/sanitizeRequest'));
  app.use('/api/agreements', require('../routes/agreements'));
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { algorithm: 'HS256' });

  // raw: true returns the bytes (and headers) instead of parsing JSON
  const api = async (method, url, user, payload, { raw = false, headers = {} } = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(user ? { authorization: `Bearer ${token(user)}` } : {}), ...headers },
      body: payload === undefined ? undefined : (typeof payload === 'string' ? payload : JSON.stringify(payload))
    });
    if (raw) return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  const stop = async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); };
  return { api, stop };
}

// Agreement refuses deleteMany on purpose, so the in-memory test database is cleared through the raw collection.
const reset = () => Promise.all([Agreement.collection.deleteMany({}), AgreementCounter.deleteMany({}), CompanyProfile.deleteMany({}), StoredFile.deleteMany({}), AuditLog.deleteMany({}), User.deleteMany({})]);

// Collects console.error / warn / log output while `fn` runs.
async function captureLogs(fn) {
  const lines = [];
  const orig = { error: console.error, warn: console.warn, log: console.log };
  for (const k of Object.keys(orig)) console[k] = (...a) => lines.push(a.map(String).join(' '));
  try { await fn(); } finally { Object.assign(console, orig); }
  return lines.join('\n');
}

module.exports = { start, reset, body, captureLogs, mkUser, mongoose, PROFILE, VIEWER, CREATOR, DELETER, Agreement, AgreementCounter, CompanyProfile, StoredFile, AuditLog };

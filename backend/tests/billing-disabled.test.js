// Quotes & Invoices are disconnected: the real app must not expose them, must not read or write their data, and
// everything that used to touch them must keep working. Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongod;
let base;
let srv;
let appServer;
let token;
let clientId;

before(async () => {
  mongod = await MongoMemoryServer.create();
  Object.assign(process.env, {
    NODE_ENV: 'test', PORT: '0', MONGODB_URI: mongod.getUri(), JWT_SECRET: 'x'.repeat(32), RESEND_API_KEY: 're_test',
    RESEND_BASE_URL: 'http://127.0.0.1:9',
  });
  delete process.env.ENABLE_BILLING; // the default: disconnected
  const app = require('../server'); // the real application, exactly as it runs in production
  appServer = app.server;
  for (let i = 0; i < 50 && mongoose.connection.readyState !== 1; i++) await new Promise((r) => setTimeout(r, 100));
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;

  const User = require('../models/User');
  const jwt = require('jsonwebtoken');
  const admin = await User.create({ firstName: 'A', lastName: 'Admin', email: 'a@t.com', password: 'secret12', role: 'superadmin' });
  token = jwt.sign({ id: admin._id }, process.env.JWT_SECRET);

  // Existing billing data that must be left exactly as it is
  const db = mongoose.connection.db;
  clientId = new mongoose.Types.ObjectId();
  await db.collection('clients').insertOne({ _id: clientId, companyName: 'Acme', isActive: true, allocatedBudget: 1000, contacts: [] });
  await db.collection('quotes').insertOne({ client: clientId, status: 'accepted', totalAmount: 300, quoteNumber: 'QT1' });
  await db.collection('invoices').insertOne({ client: clientId, status: 'paid', totalAmount: 200, paidAmount: 200, invoiceNumber: 'INV1', isActive: true });
});
after(async () => {
  srv.close();
  appServer.close();
  await mongoose.disconnect();
  await mongod.stop();
});

const call = (method, url) => fetch(base + url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });

test('the quote and invoice APIs are gone: every route is a 404, even for a superadmin', async () => {
  for (const [method, url] of [
    ['GET', '/quotes'], ['GET', '/quotes/stats'], ['POST', '/quotes'], ['GET', '/quotes/507f1f77bcf86cd799439011'],
    ['GET', '/invoices'], ['GET', '/invoices/stats'], ['POST', '/invoices'], ['GET', '/invoices/overdue'], ['POST', '/invoices/507f1f77bcf86cd799439011/send'],
  ]) {
    const res = await call(method, url);
    assert.equal(res.status, 404, `${method} ${url}`);
  }
});

test('the dashboard still works and reports no billing figures', async () => {
  const res = await call('GET', '/dashboard');
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.deepEqual(data.invoices, { paidThisMonth: { total: 0, count: 0 }, outstanding: { total: 0, count: 0 }, overdue: { total: 0, count: 0 } });
  assert.ok(data.clients && data.leads && data.projects); // everything else is intact

  const rev = await (await call('GET', '/dashboard/revenue')).json();
  assert.equal(rev.data.totalRevenue, 0);
  assert.deepEqual(rev.data.byService, []);
});

test('reports: revenue and invoice reports are unavailable; the others still work', async () => {
  assert.equal((await call('GET', '/reports/revenue-by-service')).status, 404);
  assert.equal((await call('GET', '/reports/export/invoices')).status, 400);
  assert.equal((await call('GET', '/reports/export/leads')).status, 200);
  assert.equal((await call('GET', '/reports/export/clients')).status, 200);
  assert.equal((await call('GET', '/reports/sales-pipeline')).status, 200);
});

test('client budget summary ignores quotes and invoices (nothing is read), the rest is correct', async () => {
  const res = await call('GET', `/clients/${clientId}/budget-summary`);
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.committed, 0); // the accepted quote (300) and invoice (200) in the database are NOT counted
  assert.equal(data.allocatedBudget, 1000);
  assert.equal(data.remaining, 1000);
});

test('projects that reference a quote still load; admin stats still load', async () => {
  const projectId = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('projects').insertOne({ _id: projectId, name: 'P', client: clientId, quote: new mongoose.Types.ObjectId(), isActive: true, status: 'planning', team: [], activities: [], timeEntries: [] });
  const res = await call('GET', `/projects/${projectId}`);
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(typeof data.quote, 'string'); // left as a plain id: not populated from the disconnected Quote collection
  const stats = await call('GET', '/admin/stats');
  assert.equal(stats.status, 200);
  assert.equal((await stats.json()).data.invoices.total, 0);
});

test('nothing was written to or removed from the billing collections, and the code and models are still in the project', async () => {
  const db = mongoose.connection.db;
  assert.equal(await db.collection('quotes').countDocuments(), 1);
  assert.equal(await db.collection('invoices').countDocuments(), 1);
  const fs = require('fs');
  const path = require('path');
  for (const f of ['models/Quote.js', 'models/Invoice.js', 'controllers/quoteController.js', 'controllers/invoiceController.js', 'routes/quotes.js', 'routes/invoices.js']) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', f)), `${f} should still exist`);
  }
});

test('default settings no longer create quote/invoice settings', async () => {
  const Settings = require('../models/Settings');
  const res = await call('POST', '/admin/init-settings');
  assert.ok(res.status < 300, `init-settings -> ${res.status}`);
  const keys = (await Settings.find().select('key').lean()).map((s) => s.key);
  assert.ok(keys.includes('company_name'));
  assert.ok(!keys.some((k) => /^(quote_|invoice_)|tax_rate/.test(k)), `unexpected billing settings: ${keys}`);
});

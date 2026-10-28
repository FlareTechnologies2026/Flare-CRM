// Shared helpers for the Expenses tests (not a test file itself): in-memory database, a mini app with the real expense
// routes, request helpers (JSON and multipart) and small file/expense builders. Nothing is emailed.
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser } = fx;
const Expense = require('../models/Expense');
const ExpenseCategoryBudget = require('../models/ExpenseCategoryBudget');
const { EXPENSE_CATEGORIES } = require('../utils/expenseCategories');

const VIEW = ['expenses.view', 'expenses.create', 'expenses.edit', 'expenses.delete'];

const pdfBytes = (n = 200) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(n, 0x20)]);
const jpegBytes = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
const pngBytes = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);

async function start({ mount } = {}) {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Expense.init(), ExpenseCategoryBudget.init()]);
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/expenses', require('../routes/expenses'));
  if (mount) mount(app);
  app.use(require('../middleware/errorHandler').errorHandler);
  const srv = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { algorithm: 'HS256' });

  // body: a plain object (JSON), or a FormData when `form` is used
  const api = async (method, url, user, body, extraHeaders = {}) => {
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const res = await fetch(base + url, {
      method,
      headers: { ...(isForm || body === undefined ? {} : { 'content-type': 'application/json' }), ...(user ? { authorization: `Bearer ${token(user)}` } : {}), ...extraHeaders },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body)
    });
    const type = res.headers.get('content-type') || '';
    const out = { status: res.status, headers: res.headers };
    if (type.includes('json')) out.body = await res.json();
    else if (type.startsWith('text/')) out.body = await res.text();
    else out.raw = Buffer.from(await res.arrayBuffer());
    return out;
  };
  const stop = async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); };
  return { api, stop, base };
}

// Multipart body for create / update. `file` is a Buffer (or null for none); `mime` is what the "browser" claims.
function form(fields, file = pdfBytes(), { mime = 'application/pdf', name = 'receipt.pdf' } = {}) {
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => { if (v !== undefined) fd.append(k, String(v)); });
  if (file) fd.append('receipt', new Blob([file], { type: mime }), name);
  return fd;
}

// A generous saved limit for every category, so tests that are not about budgets are never blocked by them.
const setBigLimits = (limit = 1000000) => Promise.all(EXPENSE_CATEGORIES.map((category) => ExpenseCategoryBudget.updateOne({ category }, { $set: { monthlyLimit: limit } }, { upsert: true })));

// An expense written straight to the database (legacy-style receipt included).
const mkExpense = (paidBy, over = {}) => Expense.create({
  description: 'Taxi',
  amount: 100,
  category: 'Travel',
  paidBy: paidBy._id,
  createdBy: paidBy._id,
  date: new Date('2026-10-10T06:30:00Z'),
  receipt: { data: pdfBytes().toString('base64'), contentType: 'application/pdf', filename: 'r.pdf', size: 209 },
  ...over
});

const fields = (over = {}) => ({ description: 'Cab to client', amount: 250, category: 'Travel', date: '2026-10-10', ...over });

module.exports = { start, form, setBigLimits, mkExpense, fields, mkUser, mongoose, fx, VIEW, pdfBytes, jpegBytes, pngBytes };

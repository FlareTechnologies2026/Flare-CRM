// Startup checks, NoSQL operator rejection, JWT algorithm pinning, generic production errors and the new Joi schemas.
// In-memory MongoDB only. Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');
const { validateEnv, assertEnv, JWT_PLACEHOLDER } = require('../config/env');
const sanitizeRequest = require('../middleware/sanitizeRequest');
const { errorHandler, AppError } = require('../middleware/errorHandler');
const { schemas } = require('../middleware/validate');
const { protect } = require('../middleware/auth');

const { mongoose, mkUser } = fx;
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const good = { NODE_ENV: 'production', MONGODB_URI: 'mongodb://x/y', JWT_SECRET: 'a'.repeat(40), FRONTEND_URL: 'https://crm.example.com' };

test('env validation: production refuses to start without a proper configuration, and never prints values', () => {
  assert.deepEqual(validateEnv(good), []);
  assert.deepEqual(validateEnv({ NODE_ENV: 'development' }), []); // development is not blocked
  assert.match(validateEnv({ ...good, MONGODB_URI: '' }).join(), /MONGODB_URI/);
  assert.match(validateEnv({ ...good, JWT_SECRET: '' }).join(), /JWT_SECRET is missing/);
  assert.match(validateEnv({ ...good, JWT_SECRET: 'short' }).join(), /shorter than 32/);
  assert.match(validateEnv({ ...good, JWT_SECRET: JWT_PLACEHOLDER }).join(), /placeholder/);
  assert.match(validateEnv({ ...good, FRONTEND_URL: '' }).join(), /FRONTEND_URL/);
  assert.throws(() => assertEnv({ ...good, JWT_SECRET: 'short' }), (e) => !e.message.includes('short\n') && /JWT_SECRET/.test(e.message));
  const leak = 'Zq9-very-secret-value-that-is-too-short';
  assert.doesNotMatch(validateEnv({ ...good, JWT_SECRET: leak.slice(0, 20) }).join(), /Zq9/);
});

async function withApp(setup, fn) {
  const app = express();
  app.use(express.json());
  setup(app);
  app.use(errorHandler);
  const srv = http.createServer(app).listen(0);
  try { return await fn(`http://127.0.0.1:${srv.address().port}`); } finally { srv.close(); }
}

test('operator keys in body and query are rejected with 400; normal requests pass', async () => {
  await withApp((app) => { app.use(sanitizeRequest); app.all('/x', (req, res) => res.json({ ok: true })); }, async (base) => {
    const post = (body) => fetch(`${base}/x`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ email: 'a@b.c', tags: ['x'], nested: { fine: 1 } })).status, 200);
    assert.equal((await post({ email: { $ne: null } })).status, 400);
    assert.equal((await post({ a: [{ b: { $gt: '' } }] })).status, 400);
    assert.equal((await post({ 'a.b': 1 })).status, 400);
    assert.equal((await fetch(`${base}/x?status=active`)).status, 200);
    assert.equal((await fetch(`${base}/x?email[$ne]=x`)).status, 400);
  });
});

test('JWT: a valid HS256 token works, a token signed with another algorithm is refused', async () => {
  const u = await mkUser('jwt@x.com');
  const hit = (token) => withApp((app) => { app.get('/me', protect, (req, res) => res.json({ ok: true })); },
    (base) => fetch(`${base}/me`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.status));
  assert.equal(await hit(jwt.sign({ id: u._id }, process.env.JWT_SECRET, { algorithm: 'HS256' })), 200);
  assert.equal(await hit(jwt.sign({ id: u._id }, process.env.JWT_SECRET, { algorithm: 'HS512' })), 401);
  assert.equal(await hit(jwt.sign({ id: u._id }, '', { algorithm: 'none' })), 401);
  process.env.JWT_EXPIRE = process.env.JWT_EXPIRE || '1h';
  assert.equal(jwt.decode(u.getSignedJwtToken(), { complete: true }).header.alg, 'HS256'); // issued tokens are pinned too
});

test('errors: production hides internal messages of unexpected 5xx, keeps deliberate ones and all 4xx', async () => {
  const prev = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    await withApp((app) => {
      app.get('/boom', () => { throw new Error('connection to db-host-17 refused'); });
      app.get('/deliberate', (req, res, next) => next(new AppError('File is damaged', 500)));
      app.get('/bad', (req, res, next) => next(new AppError('Name is required', 400)));
    }, async (base) => {
      const boom = await fetch(`${base}/boom`);
      const body = await boom.json();
      assert.equal(boom.status, 500);
      assert.doesNotMatch(JSON.stringify(body), /db-host|refused|stack/i);
      assert.equal((await (await fetch(`${base}/deliberate`)).json()).message, 'File is damaged');
      assert.equal((await (await fetch(`${base}/bad`)).json()).message, 'Name is required');
    });
  } finally { process.env.NODE_ENV = prev; }
});

test('new Joi schemas strip unknown / protected fields and reject bad values', () => {
  const contact = schemas.clientContact.validate({ firstName: 'A', lastName: 'B', email: 'a@b.co', _id: '1', isPrimary: true }, { stripUnknown: true });
  assert.equal(contact.error, undefined);
  assert.equal(contact.value._id, undefined);
  assert.ok(schemas.clientContact.validate({ firstName: 'A' }).error);
  const comm = schemas.clientCommunication.validate({ type: 'call', subject: 'Hi', user: 'someone-else' }, { stripUnknown: true });
  assert.equal(comm.value.user, undefined);
  assert.ok(schemas.clientCommunication.validate({ type: 'fax', subject: 'x' }).error);
  assert.ok(schemas.clientContract.validate({ name: 'C', type: 'retainer', startDate: '2026-01-01', value: -1 }).error);
  assert.ok(schemas.clientSubscription.validate({ service: 'nope', startDate: '2026-01-01', price: 1 }).error);
  assert.ok(schemas.leadActivity.validate({ type: 'note' }).error);
  assert.ok(schemas.userAvailability.validate({ availability: 'asleep' }).error);
  assert.equal(schemas.userAvailability.validate({ availability: 'available' }).error, undefined);
});

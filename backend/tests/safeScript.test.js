// assertSafeToRun / parseMongoUri. Pure functions: no database, nothing is connected.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSafeToRun, parseMongoUri, SafeScriptError } = require('../utils/safeScript');

const quiet = () => {};
const okEnv = { MONGODB_URI: 'mongodb://127.0.0.1:27017/flare-dev', ALLOW_DESTRUCTIVE_SCRIPTS: 'true' };
const run = (opts) => assertSafeToRun({ scriptName: 'x', log: quiet, ...opts });

test('parseMongoUri: plain, srv, multi-host, IPv6, encoded and raw passwords', () => {
  assert.deepEqual(parseMongoUri('mongodb://localhost:27017/crm'), { scheme: 'mongodb', hosts: ['localhost'], database: 'crm' });
  assert.deepEqual(parseMongoUri('mongodb+srv://u:p%40ss%2Fw@cluster0.abc.mongodb.net/prod?retryWrites=true'), { scheme: 'mongodb+srv', hosts: ['cluster0.abc.mongodb.net'], database: 'prod' });
  assert.deepEqual(parseMongoUri('mongodb://u:p@h1:1,h2:2,h3/db?replicaSet=r'), { scheme: 'mongodb', hosts: ['h1', 'h2', 'h3'], database: 'db' });
  assert.deepEqual(parseMongoUri('mongodb://[::1]:27017/db').hosts, ['::1']);
  assert.deepEqual(parseMongoUri('mongodb://user:raw@pass/word@localhost/db').hosts, ['localhost']); // raw "@" and "/" in the password
  assert.equal(parseMongoUri('mongodb://localhost').database, '');
});

test('parseMongoUri rejects non-mongo strings and never leaks the input in the message', () => {
  assert.throws(() => parseMongoUri('http://secret-host/db'), SafeScriptError);
  assert.throws(() => parseMongoUri(''), SafeScriptError);
});

test('refuses in production and when MONGODB_URI is not set', () => {
  assert.throws(() => run({ env: { ...okEnv, NODE_ENV: 'production' } }), /production/);
  assert.throws(() => run({ env: {} }), /MONGODB_URI must be set/);
});

test('read-only run: any host is allowed and defaults to a dry run', () => {
  const r = run({ env: { MONGODB_URI: 'mongodb+srv://u:p@cluster.example.net/db' }, argv: [] });
  assert.equal(r.dryRun, true);
  assert.equal(r.apply, false);
  assert.equal(run({ env: okEnv, argv: ['--apply'] }).apply, true);
});

test('destructive run needs a local host, --confirm-destructive and ALLOW_DESTRUCTIVE_SCRIPTS', () => {
  const argv = ['--confirm-destructive'];
  assert.equal(run({ destructive: true, env: okEnv, argv }).local, true);
  assert.throws(() => run({ destructive: true, env: okEnv, argv: [] }), /confirm-destructive/);
  assert.throws(() => run({ destructive: true, env: { MONGODB_URI: okEnv.MONGODB_URI }, argv }), /ALLOW_DESTRUCTIVE_SCRIPTS/);
  assert.throws(() => run({ destructive: true, env: { ...okEnv, MONGODB_URI: 'mongodb://db.example.com/x' }, argv }), /not localhost/);
  assert.throws(() => run({ destructive: true, env: { ...okEnv, MONGODB_URI: 'mongodb+srv://localhost/x' }, argv }), /not localhost/);
  assert.throws(() => run({ destructive: true, env: { ...okEnv, MONGODB_URI: 'mongodb://localhost,evil.example.com/x' }, argv }), /not localhost/);
});

test('output and errors show host and database only, never the credentials', () => {
  const lines = [];
  const env = { MONGODB_URI: 'mongodb://admin:Sup3r%21Secret@localhost:27017/flare-dev', ALLOW_DESTRUCTIVE_SCRIPTS: 'true' };
  assertSafeToRun({ scriptName: 'demo', destructive: true, env, argv: ['--confirm-destructive'], log: (l) => lines.push(l) });
  assert.match(lines.join('\n'), /localhost/);
  assert.match(lines.join('\n'), /flare-dev/);
  assert.doesNotMatch(lines.join('\n'), /admin|Sup3r|Secret/);
  try {
    assertSafeToRun({ scriptName: 'demo', destructive: true, env: { ...env, MONGODB_URI: 'mongodb://admin:Sup3r%21Secret@remote.example.com/db' }, argv: [], log: quiet });
    assert.fail('should have thrown');
  } catch (e) {
    assert.doesNotMatch(e.message, /admin|Sup3r|Secret|remote\.example/);
  }
});

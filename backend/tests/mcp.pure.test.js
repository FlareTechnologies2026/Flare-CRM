// MCP door, parts that need no database or network: key format, allowlist, limiter, response hygiene, env checks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const keys = require('../utils/mcpKeys');
const { match, RULES, SCOPES, EXPORT_TYPES } = require('../mcp/allowlist');
const { createLimiter, stripSecrets, capLimit, capCsv, MAX_LIST_LIMIT } = require('../mcp/limits');
const { validateEnv } = require('../config/env');

const ID = 'a'.repeat(24);

test('keys: generated key parses, matches its hash and nothing else', () => {
  const { key, prefix, hash } = keys.generateKey();
  assert.match(key, keys.KEY_RE);
  assert.equal(keys.parseKey(key).prefix, prefix);
  assert.ok(keys.keyMatches(key, hash));
  assert.ok(!keys.keyMatches(key + 'x', hash));
  assert.ok(!keys.keyMatches(keys.generateKey().key, hash));
  assert.notEqual(hash, key); // only the hash is stored
});

test('keys: malformed input is rejected without throwing', () => {
  for (const bad of [undefined, null, 42, {}, '', 'flr_mcp_', 'flr_mcp_zzzzzzzz_' + 'a'.repeat(43), 'x'.repeat(500)]) {
    assert.equal(keys.parseKey(bad), null);
  }
  assert.equal(keys.keyMatches(undefined, 'ab'), false);
  assert.equal(keys.keyMatches('k', 'not-hex'), false);
});

test('allowlist: there is no DELETE rule and DELETE is always refused', () => {
  assert.ok(RULES.every((r) => r.method !== 'DELETE'));
  for (const p of ['/leads/' + ID, '/clients/' + ID, '/cards/' + ID, '/boards/' + ID, '/investors/' + ID]) {
    const m = match('DELETE', p);
    assert.equal(m.allowed, false);
    assert.equal(m.reason, 'delete_never_allowed');
  }
});

test('allowlist: every rule has a known scope and matches a concrete example', () => {
  for (const r of RULES) {
    assert.ok(SCOPES.includes(r.scope), r.pattern);
    const concrete = r.pattern.replace(/:id/g, ID).replace(':type', 'leads');
    const m = match(r.method, concrete);
    assert.ok(m.allowed, `${r.method} ${r.pattern}`);
    assert.equal(m.scope, r.scope);
  }
});

test('allowlist: things that must stay out are refused', () => {
  const refused = [
    ['GET', '/users'], ['GET', '/admin/settings'], ['PUT', '/users/' + ID + '/role'],
    ['GET', '/clients/' + ID + '/credential-folders'], ['POST', '/clients/' + ID + '/credential-folders'],
    ['GET', '/broadcasts'], ['POST', '/broadcasts'], ['GET', '/auth/me'], ['POST', '/auth/login'],
    ['POST', '/investors/' + ID + '/activities'], ['POST', '/agreements/' + ID + '/void'], ['GET', '/agreements/' + ID + '/pdf'],
    ['PUT', '/agreements/company-profile'], ['POST', '/leads/import'], ['PATCH', '/leads/bulk-category'],
    ['POST', '/boards/' + ID + '/members'], ['GET', '/leads/' + ID + '/documentation/' + ID + '/file'],
    ['GET', '/expenses'], ['GET', '/leaves'], ['GET', '/kpis'], ['GET', '/calendar'], ['GET', '/team'], ['GET', '/documents/usage'],
    ['GET', '/mcp/v1/leads'], ['GET', '/'], ['GET', '']
  ];
  for (const [m, p] of refused) assert.equal(match(m, p).allowed, false, `${m} ${p}`);
});

test('allowlist: tricks around paths do not slip through', () => {
  const tricks = ['/leads/' + ID + '/../users', '//leads', '/leads/%2e%2e/users', '/leads/' + ID + '%2fdocumentation', '/leads/' + 'g'.repeat(24),
    '/leads/' + ID + '/documentation/file/extra', '/leads/stats/extra', '/leads\n/stats', '/leads/' + ID.slice(1)];
  for (const p of tricks) assert.equal(match('GET', p).allowed, false, p);
});

test('allowlist: case and trailing slash behave like the existing routers, HEAD is a GET', () => {
  assert.ok(match('GET', '/LEADS/').allowed);
  assert.ok(match('head', '/leads').allowed);
  assert.equal(match('POST', '/leads/stats').allowed, false);
  assert.equal(match('GET', '/leads/stats').pattern, '/leads/stats');
});

test('allowlist: exports are limited to four types', () => {
  assert.deepEqual(EXPORT_TYPES.sort(), ['boards', 'cards', 'clients', 'leads']);
  for (const t of EXPORT_TYPES) assert.ok(match('GET', '/reports/export/' + t).allowed);
  for (const t of ['users', 'credentials', 'audit', 'expenses', 'x']) assert.equal(match('GET', '/reports/export/' + t).allowed, false, t);
  assert.equal(match('GET', '/reports/export/leads').scope, 'exports');
});

test('allowlist: sensitive areas sit in their own scopes', () => {
  assert.equal(match('GET', '/investors').scope, 'investors');
  assert.equal(match('POST', '/agreements').scope, 'agreements');
  assert.equal(match('POST', '/leads/' + ID + '/proposal/file').scope, 'files');
  assert.equal(match('GET', '/leads').scope, 'core');
});

test('limiter: blocks past the max, resets after the window, keys are independent', () => {
  let t = 1000;
  const l = createLimiter({ windowMs: 60000, now: () => t });
  for (let i = 0; i < 3; i++) assert.ok(l.hit('a', 3).ok);
  const blocked = l.hit('a', 3);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.ok(l.hit('b', 3).ok);
  t += 60001;
  assert.ok(l.hit('a', 3).ok);
});

test('response hygiene: secrets are stripped at any depth, other data is untouched', () => {
  const out = stripSecrets({ ok: 1, password: 'x', user: { name: 'n', keyHash: 'h', list: [{ password: 'p', keep: 2 }] }, resetPasswordToken: 't' });
  assert.deepEqual(out, { ok: 1, user: { name: 'n', list: [{ keep: 2 }] } });
  assert.equal(stripSecrets(undefined), null);
  assert.ok(!JSON.stringify(stripSecrets({ toJSON() { return { a: 1, password: 'z' }; } })).includes('password'));
});

test('list cap: absent, huge, junk and small limits', () => {
  assert.equal(capLimit({}).limit, String(MAX_LIST_LIMIT));
  assert.equal(capLimit({ limit: '10000' }).limit, String(MAX_LIST_LIMIT));
  assert.equal(capLimit({ limit: 'abc' }).limit, String(MAX_LIST_LIMIT));
  assert.equal(capLimit({ limit: '-5' }).limit, String(MAX_LIST_LIMIT));
  assert.equal(capLimit({ limit: '7' }).limit, '7');
});

test('csv cap: short text passes, long text is cut at a line end and flagged', () => {
  assert.deepEqual(capCsv('a,b\n1,2\n', 100), { body: 'a,b\n1,2\n', truncated: false });
  const big = Array.from({ length: 200 }, (_, i) => `row${i},value`).join('\n');
  const r = capCsv(big, 500);
  assert.equal(r.truncated, true);
  assert.ok(Buffer.byteLength(r.body) <= 500);
  assert.ok(r.body.endsWith('\n'));
});

test('env: MCP secret is only demanded when the door is switched on, and must be strong and different', () => {
  const base = { NODE_ENV: 'production', MONGODB_URI: 'm', JWT_SECRET: 'j'.repeat(40), FRONTEND_URL: 'f' };
  assert.deepEqual(validateEnv(base), []);
  assert.deepEqual(validateEnv({ ...base, MCP_ENABLED: 'false' }), []);
  assert.equal(validateEnv({ ...base, MCP_ENABLED: 'true' }).length, 1);
  assert.equal(validateEnv({ ...base, MCP_ENABLED: 'true', MCP_JWT_SECRET: 'short' }).length, 1);
  assert.equal(validateEnv({ ...base, MCP_ENABLED: 'true', MCP_JWT_SECRET: base.JWT_SECRET }).length, 1);
  assert.deepEqual(validateEnv({ ...base, MCP_ENABLED: 'true', MCP_JWT_SECRET: 'm'.repeat(40) }), []);
  assert.ok(!JSON.stringify(validateEnv({ ...base, MCP_ENABLED: 'true', MCP_JWT_SECRET: 'zq9x-weak' })).includes('zq9x-weak'));
});

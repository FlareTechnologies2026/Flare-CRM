// Unit tests of the pure guards behind dangerous-scripts/create-staging-superadmin.js. No database, and the script
// itself is never imported (only its guard module is).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkDatabaseName, checkEmail, checkPassword } = require('../utils/stagingAdminGuards');
const { parseMongoUri } = require('../utils/safeScript');

test('only a database name containing "staging" passes', () => {
  for (const ok of ['flare-crm-staging', 'staging', 'Flare-Staging-2', 'FLARE_STAGING']) assert.equal(checkDatabaseName(ok), null, ok);
  for (const bad of ['flare-crm', 'flare-crm-prod', 'production', '', '  ', undefined, null, 'stagin', 'stag-ing']) assert.ok(checkDatabaseName(bad), String(bad));
});

test('the database name is taken from the URI, not from the credentials or host', () => {
  assert.ok(checkDatabaseName(parseMongoUri('mongodb+srv://staging:pw@staging.example.net/flare-crm?retryWrites=true').database));
  assert.equal(checkDatabaseName(parseMongoUri('mongodb+srv://u:p@host.example.net/flare-crm-staging?x=1').database), null);
  assert.ok(checkDatabaseName(parseMongoUri('mongodb+srv://u:p@host.example.net/?x=1').database));
});

test('emails are checked for format', () => {
  for (const ok of ['a@b.com', 'first.last@example.org', 'x-y@sub.example.co']) assert.equal(checkEmail(ok), null, ok);
  for (const bad of ['', undefined, 'no-at-sign', 'a@b', '@b.com', 'a b@c.com', 'a@b.c', 'a@@b.com']) assert.ok(checkEmail(bad), String(bad));
});

test('weak passwords are refused and the message never contains the password', () => {
  assert.equal(checkPassword('correct horse battery'), null);
  assert.equal(checkPassword('exactly12chr'), null);
  for (const bad of ['', 'short', '12345678901', ' leadingspace12', 'trailingspace12 ', undefined, null, 123456789012]) assert.ok(checkPassword(bad), String(bad));
  const secret = 'tooShort1';
  assert.ok(!checkPassword(secret).includes(secret));
});

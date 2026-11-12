// Pure checks for dangerous-scripts/create-staging-superadmin.js. No database, no I/O, no side effects on import,
// so they can be unit tested. Messages never contain the password.

const MIN_PASSWORD_LENGTH = 12;
// Same pattern as the email field of models/User.js, so the script cannot accept an address the model would reject.
const EMAIL_RE = /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/;

// -> null when fine, otherwise the reason. Only a database whose name contains "staging" is accepted.
function checkDatabaseName(name) {
  const n = String(name || '').trim();
  if (!n) return 'MONGODB_URI has no database name; it must name the staging database';
  if (!/staging/i.test(n)) return 'the database name must contain the word "staging" (this script never runs against any other database)';
  return null;
}

function checkEmail(email) {
  const e = String(email || '').trim();
  if (!e) return 'STAGING_ADMIN_EMAIL is not set';
  if (e.length > 254 || !EMAIL_RE.test(e)) return 'STAGING_ADMIN_EMAIL is not a valid email address';
  return null;
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) return `the password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (/^\s|\s$/.test(password)) return 'the password must not start or end with a space';
  return null;
}

module.exports = { MIN_PASSWORD_LENGTH, checkDatabaseName, checkEmail, checkPassword };

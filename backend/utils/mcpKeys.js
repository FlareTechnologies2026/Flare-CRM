// MCP access keys. Pure helpers, no database. A key looks like flr_mcp_<8 hex>_<43 url-safe chars>.
// Only the SHA-256 of the whole key is ever stored; the key itself is shown once when issued.
const crypto = require('crypto');

const KEY_RE = /^flr_mcp_([a-f0-9]{8})_([A-Za-z0-9_-]{43})$/;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function generateKey() {
  const prefix = crypto.randomBytes(4).toString('hex');
  const secret = crypto.randomBytes(32).toString('base64url');
  const key = `flr_mcp_${prefix}_${secret}`;
  return { key, prefix, hash: sha256(key) };
}

// Returns { prefix } for a well-formed key, otherwise null. Does not say anything about validity.
function parseKey(key) {
  if (typeof key !== 'string' || key.length > 80) return null;
  const m = KEY_RE.exec(key);
  return m ? { prefix: m[1] } : null;
}

// Constant-time comparison of a presented key against the stored hash.
function keyMatches(key, storedHash) {
  if (typeof key !== 'string' || typeof storedHash !== 'string') return false;
  const a = Buffer.from(sha256(key), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { generateKey, parseKey, keyMatches, sha256, KEY_RE };

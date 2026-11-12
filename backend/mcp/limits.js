// Pure helpers for the MCP door: per-key fixed-window limiter, JSON key stripping, list cap, CSV size cap.
const SECRET_KEYS = new Set(['password', 'keyHash', 'resetPasswordToken', 'resetPasswordExpire', 'passwordResetToken', 'passwordResetExpires']);
const MAX_LIST_LIMIT = 50;
const MAX_EXPORT_BYTES = 256 * 1024;

function createLimiter({ windowMs = 60000, now = Date.now } = {}) {
  const buckets = new Map();
  return {
    // -> { ok, retryAfterSec, remaining }
    hit(key, max) {
      const t = now();
      let b = buckets.get(key);
      if (!b || t >= b.resetAt) { b = { count: 0, resetAt: t + windowMs }; buckets.set(key, b); }
      if (b.count >= max) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - t) / 1000)), remaining: 0 };
      b.count += 1;
      if (buckets.size > 5000) for (const [k, v] of buckets) if (t >= v.resetAt) buckets.delete(k);
      return { ok: true, retryAfterSec: 0, remaining: max - b.count };
    }
  };
}

// Removes secret-looking keys anywhere in a JSON-able value. Works on a plain copy (applies toJSON of Mongoose documents).
function stripSecrets(value) {
  const plain = JSON.parse(JSON.stringify(value === undefined ? null : value));
  const walk = (v) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) { if (SECRET_KEYS.has(k)) delete v[k]; else walk(v[k]); }
    }
  };
  walk(plain);
  return plain;
}

// Clamp ?limit= to MAX_LIST_LIMIT (set it when absent).
function capLimit(query) {
  const n = parseInt(query.limit, 10);
  query.limit = String(Number.isFinite(n) && n > 0 ? Math.min(n, MAX_LIST_LIMIT) : MAX_LIST_LIMIT);
  return query;
}

// Cuts text at the last newline inside the byte budget. -> { body, truncated }
function capCsv(text, maxBytes = MAX_EXPORT_BYTES) {
  const s = typeof text === 'string' ? text : Buffer.from(text).toString('utf8');
  if (Buffer.byteLength(s) <= maxBytes) return { body: s, truncated: false };
  const cut = Buffer.from(s).subarray(0, maxBytes).toString('utf8');
  const nl = cut.lastIndexOf('\n');
  return { body: nl > 0 ? cut.slice(0, nl + 1) : cut, truncated: true };
}

module.exports = { createLimiter, stripSecrets, capLimit, capCsv, MAX_LIST_LIMIT, MAX_EXPORT_BYTES };

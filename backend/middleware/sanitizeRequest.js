const { AppError } = require('./errorHandler');

// NoSQL operator injection: a client that sends {"email": {"$ne": null}} (or ?email[$ne]=x) can turn a lookup into a
// match-everything query. No legitimate request uses keys that start with "$" or contain ".", so such requests are rejected.
const MAX_DEPTH = 12;

function hasBadKey(value, depth = 0) {
  if (value === null || typeof value !== 'object') return false;
  if (depth > MAX_DEPTH) return true; // absurdly deep: treat as hostile
  if (Array.isArray(value)) return value.some((v) => hasBadKey(v, depth + 1));
  return Object.keys(value).some((k) => k.startsWith('$') || k.includes('.') || hasBadKey(value[k], depth + 1));
}

function sanitizeRequest(req, res, next) {
  if (hasBadKey(req.body) || hasBadKey(req.query) || hasBadKey(req.params)) {
    return next(new AppError('Invalid request', 400));
  }
  next();
}

module.exports = sanitizeRequest;
module.exports.hasBadKey = hasBadKey;

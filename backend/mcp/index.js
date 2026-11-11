// The MCP door: /api/mcp/v1. It mounts the existing routers (same controllers, same Joi validation, same permission
// checks) behind a separate login, a deny-by-default allowlist, per-key limits and its own audit trail.
const express = require('express');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const McpCredential = require('../models/McpCredential');
const McpAuditLog = require('../models/McpAuditLog');
const { parseKey, keyMatches } = require('../utils/mcpKeys');
const ctx = require('../utils/requestContext');
const { match, RULES, SCOPES } = require('./allowlist');
const { createLimiter, stripSecrets, capLimit, capCsv } = require('./limits');

const TOKEN_TTL_SEC = Number(process.env.MCP_TOKEN_TTL_SEC) || 15 * 60;
const READS_PER_MIN = Number(process.env.MCP_READS_PER_MIN) || 120;
const WRITES_PER_MIN = Number(process.env.MCP_WRITES_PER_MIN) || 30;
const CONTRACT_VERSION = 1;

const enabled = () => process.env.MCP_ENABLED === 'true' && !!process.env.MCP_JWT_SECRET;
const clean = (p) => String(p || '').split('?')[0].slice(0, 300);
const deny = (res, status, message) => res.status(status).json({ success: false, message });

const router = express.Router();
const limiter = createLimiter({ windowMs: 60000 });

// 1. Kill switch.
router.use((req, res, next) => {
  if (enabled()) return next();
  McpAuditLog.record({ event: 'disabled', method: req.method, path: clean(req.originalUrl), status: 503, ip: req.ip });
  return deny(res, 503, 'MCP access is not enabled');
});

// 2. Audit every request when it finishes (status, reason and timing only; never bodies, keys or tokens).
router.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    const event = req.mcpEvent || (res.statusCode === 403 ? 'denied' : res.statusCode === 429 ? 'rate_limited' : 'request');
    McpAuditLog.record({
      credential: req.mcp && req.mcp.credentialId, user: req.user && req.user._id, keyPrefix: req.mcpPrefix,
      event, method: req.method, path: clean(req.originalUrl), status: res.statusCode,
      reason: req.mcpReason, ip: req.ip, durationMs: Date.now() - started
    });
  });
  next();
});

// 3. Exchange a key for a short-lived token. Failures are indistinguishable from each other.
const tokenLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: Number(process.env.MCP_TOKEN_RATE_PER_HOUR) || 60,
  message: { success: false, message: 'Too many token requests, try again later' },
  standardHeaders: true, legacyHeaders: false
});

router.post('/auth/token', tokenLimiter, async (req, res) => {
  const fail = (reason) => { req.mcpEvent = 'token_refused'; req.mcpReason = reason; return deny(res, 401, 'Invalid or expired key'); };
  try {
    const key = req.body && req.body.key;
    const parsed = parseKey(key);
    if (!parsed) return fail('malformed');
    req.mcpPrefix = parsed.prefix;
    const cred = await McpCredential.findOne({ prefix: parsed.prefix }).select('+keyHash');
    if (!cred || !keyMatches(key, cred.keyHash)) return fail('unknown_or_wrong');
    if (!cred.isUsable()) return fail(cred.revokedAt ? 'revoked' : 'expired');
    const user = await User.findById(cred.user);
    if (!user || !user.isActive) return fail('user_inactive');
    if (user.role === 'superadmin') return fail('superadmin_refused');
    const token = jwt.sign({ id: String(user._id), cid: String(cred._id), typ: 'mcp' }, process.env.MCP_JWT_SECRET, { algorithm: 'HS256', expiresIn: TOKEN_TTL_SEC });
    McpCredential.updateOne({ _id: cred._id }, { lastUsedAt: new Date() }).catch(() => {});
    req.mcp = { credentialId: cred._id }; req.user = user; req.mcpEvent = 'token_issued';
    return res.json({ success: true, data: { token, expiresInSec: TOKEN_TTL_SEC, scopes: cred.scopes, credentialExpiresAt: cred.expiresAt } });
  } catch (e) {
    return deny(res, 500, 'Something went wrong');
  }
});

// 4. Authenticate: MCP token only (a normal CRM token fails here because it is signed with a different secret).
router.use(async (req, res, next) => {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) { req.mcpReason = 'no_token'; return deny(res, 401, 'Not authorized'); }
    const dec = jwt.verify(token, process.env.MCP_JWT_SECRET, { algorithms: ['HS256'] });
    if (dec.typ !== 'mcp') throw new Error('type');
    const cred = await McpCredential.findById(dec.cid);
    if (!cred || !cred.isUsable() || String(cred.user) !== String(dec.id)) { req.mcpReason = 'credential_unusable'; return deny(res, 401, 'Not authorized'); }
    const user = await User.findById(dec.id);
    if (!user || !user.isActive) { req.mcpReason = 'user_inactive'; return deny(res, 401, 'Not authorized'); }
    if (user.role === 'superadmin') { req.mcpReason = 'superadmin_refused'; return deny(res, 403, 'Not available for this account'); }
    req.user = user;
    req.mcp = { credentialId: cred._id, scopes: cred.scopes };
    next();
  } catch (e) {
    req.mcpReason = 'bad_token';
    return deny(res, 401, 'Not authorized');
  }
});

// 5. Small built-in endpoints (no allowlist entry needed; read-only, no secrets).
router.get('/auth/whoami', (req, res) => res.json({
  success: true,
  data: { id: req.user._id, name: `${req.user.firstName} ${req.user.lastName}`, role: req.user.role, permissions: req.user.permissions || [], scopes: req.mcp.scopes }
}));
router.get('/contract', (req, res) => res.json({
  success: true,
  data: { version: CONTRACT_VERSION, scopes: SCOPES, rules: RULES.map(({ method, pattern, scope }) => ({ method, pattern, scope })) }
}));

// 6. Allowlist + scope gate.
router.use((req, res, next) => {
  const m = match(req.method, req.path);
  if (!m.allowed) { req.mcpReason = m.reason; return deny(res, 403, 'This action is not available through MCP'); }
  if (!req.mcp.scopes.includes(m.scope)) { req.mcpReason = `scope_${m.scope}_missing`; return deny(res, 403, 'This key does not include that area'); }
  req.mcpMatch = m;
  next();
});

// 7. Per-key rate limit (reads and writes counted separately).
router.use((req, res, next) => {
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  const r = limiter.hit(`${req.mcp.credentialId}:${isRead ? 'r' : 'w'}`, isRead ? READS_PER_MIN : WRITES_PER_MIN);
  if (!r.ok) { res.set('Retry-After', String(r.retryAfterSec)); return deny(res, 429, 'Too many requests for this key, slow down'); }
  next();
});

// 8. Response hygiene: strip secrets, cap list size, cap CSV size.
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') capLimit(req.query);
  const json = res.json.bind(res);
  res.json = (body) => json(stripSecrets(body));
  if (req.mcpMatch.pattern === '/reports/export/:type') {
    const send = res.send.bind(res);
    res.send = (body) => {
      if (typeof body === 'string' || Buffer.isBuffer(body)) {
        const { body: out, truncated } = capCsv(body);
        if (truncated) res.set('X-MCP-Truncated', 'true');
        return send(out);
      }
      return send(body);
    };
  }
  next();
});

// 9. Hand over to the existing routers. `protect` sees req.mcp and accepts the already-authenticated user.
const sub = express.Router();
sub.use('/leads', require('../routes/leads'));
sub.use('/clients', require('../routes/clients'));
sub.use('/investors', require('../routes/investors'));
const boardRoutes = require('../routes/boards');
sub.use('/boards', boardRoutes.boards);
sub.use('/lists', boardRoutes.lists);
sub.use('/cards', boardRoutes.cards);
sub.use('/agreements', require('../routes/agreements'));
sub.use('/reports', require('../routes/reports'));
sub.use('/dashboard', require('../routes/dashboard'));
sub.use('/services', require('../routes/services'));
router.use((req, res, next) => ctx.run({ via: 'mcp', credentialId: String(req.mcp.credentialId) }, () => sub(req, res, next)));

module.exports = { router, CONTRACT_VERSION };

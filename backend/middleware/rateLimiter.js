const rateLimit = require('express-rate-limit');

const isDev = process.env.NODE_ENV === 'development';

// General API rate limiter
const apiLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: isDev ? 1000 : (parseInt(process.env.RATE_LIMIT_MAX) || 1000), // a page load makes many calls and an office shares one IP
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Stricter limiter for auth routes
const authLimiter = rateLimit({
  windowMs: isDev ? 15 * 60 * 1000 : 60 * 60 * 1000, // 15 min in dev, 1 hour in prod
  max: isDev ? 100 : 10, // 100 in dev, 10 in prod
  message: {
    success: false,
    message: 'Too many login attempts, please try again after an hour'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Limiter for password reset
const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // 3 attempts per hour
  message: {
    success: false,
    message: 'Too many password reset attempts, please try again after an hour'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Limiter for export operations
const exportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20, // 20 exports per hour
  message: {
    success: false,
    message: 'Too many export requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Attendance check-in and check-out: per person, not per address, because a whole office shares one IP.
// Mount it after `protect`.
const punchLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10,
  keyGenerator: (req) => String(req.user._id),
  message: {
    success: false,
    message: 'Too many attempts, please wait a minute and try again'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Attendance requests: each one emails the approvers. Per person; mount it after `protect`.
const attendanceRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
  keyGenerator: (req) => String(req.user._id),
  message: {
    success: false,
    message: 'Too many requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Attendance live status: per person, like the punches. Mount it after `protect`.
const presenceLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10,
  keyGenerator: (req) => String(req.user._id),
  message: {
    success: false,
    message: 'Too many status changes, please wait a minute and try again'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Trello webhook. A burst beyond this is not lost: Trello retries, and the daily sync repairs the rest.
const trelloWebhookLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120,
  message: {
    success: false,
    message: 'Too many requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Settings -> Trello "Sync now": one a minute for everyone, because it reads every linked board.
const trelloSyncLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 1,
  keyGenerator: () => 'trello-sync',
  message: {
    success: false,
    message: 'The sync ran less than a minute ago. Please wait a moment.'
  },
  standardHeaders: true,
  legacyHeaders: false
});

module.exports = {
  apiLimiter,
  authLimiter,
  passwordResetLimiter,
  exportLimiter,
  punchLimiter,
  attendanceRequestLimiter,
  presenceLimiter,
  trelloWebhookLimiter,
  trelloSyncLimiter
};

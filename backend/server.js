const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
require('dotenv').config();
require('./config/env').assertEnv(); // stops a production server that has a missing, short or placeholder secret

const connectDB = require('./config/db');
const { errorHandler, notFound } = require('./middleware/errorHandler');
const { apiLimiter } = require('./middleware/rateLimiter');
const sanitizeRequest = require('./middleware/sanitizeRequest');

// Route files
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const serviceRoutes = require('./routes/services');
const leadRoutes = require('./routes/leads');
const investorRoutes = require('./routes/investors');
const clientRoutes = require('./routes/clients');
const boardRoutes = require('./routes/boards');
const { BILLING_ENABLED } = require('./utils/featureFlags');
const dashboardRoutes = require('./routes/dashboard');
const reportRoutes = require('./routes/reports');
const adminRoutes = require('./routes/admin');
const expenseRoutes = require('./routes/expenses');
const leaveRoutes = require('./routes/leaves');
const contactRoutes = require('./routes/contact');
const broadcastRoutes = require('./routes/broadcasts');
const cronRoutes = require('./routes/cron');
const webhookRoutes = require('./routes/webhooks');
const calendarRoutes = require('./routes/calendar');
const kpiRoutes = require('./routes/kpis');

// Fail at startup (not on the first upload) if FILE_STORAGE_DRIVER names a driver that doesn't exist
require('./services/fileStorage').assertConfigured();

// Connect to database
// Make sure the built-in roles exist once the database is up (no-op when they already do)
connectDB()
  .then(() => {
    // Sends scheduled broadcasts from inside the app (production only; see services/broadcastScheduler.js).
    require('./services/broadcastScheduler').start();
    // Nightly Trello repair at 23:45 IST (production only, while the sync is on; see services/trello/scheduler.js).
    require('./services/trello/scheduler').start();
    return Promise.all([require('./services/roles').ensureSystemRoles(), require('./services/jobRoles').ensureSeedJobRoles()]);
  })
  .catch((err) => console.error('Could not set up built-in roles / job roles:', err.message));

const app = express();

// Traffic arrives through a single reverse-proxy hop (the reverse proxy: Caddy on AWS). Trust exactly one hop so
// express-rate-limit (and anything else reading req.ip) sees the real client IP
// from X-Forwarded-For, not the proxy's IP.
app.set('trust proxy', 1);

// Security middleware (applies to all requests)
app.use(helmet());

// CORS — API only. /admin static assets must not be gated by API origin checks
// (Vite module scripts send Origin even for same-host asset loads).
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map(url => url.trim());

const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    // In development, allow all localhost origins
    if (process.env.NODE_ENV === 'development' && /^http:\/\/localhost:\d+$/.test(origin)) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use('/api', cors(corsOptions));

// Provider webhooks need the RAW body to verify their signature, so they are mounted before the JSON parser.
app.use('/api/webhooks', webhookRoutes);

// Rate limit every API call except the secret-protected scheduler endpoints (GitHub Actions calls those). Webhooks are
// mounted above and are not limited.
app.use('/api', (req, res, next) => (req.originalUrl.startsWith('/api/cron') ? next() : apiLimiter(req, res, next)));

// Body parser: 1 MB everywhere. Broadcasts carry attachments as base64 (up to 5 x 400 KB), so only they get more.
app.use('/api/broadcasts', express.json({ limit: '4mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Reject Mongo operator keys ($ne, a.b) in body, query and params
app.use('/api', sanitizeRequest);

// Mount routers
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/services', serviceRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/investors', investorRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/boards', boardRoutes.boards);
app.use('/api/lists', boardRoutes.lists);
app.use('/api/cards', boardRoutes.cards);
// Quotes & Invoices are disconnected (code kept, nothing mounted). Set ENABLE_BILLING=true to bring the APIs back.
if (BILLING_ENABLED) {
  app.use('/api/quotes', require('./routes/quotes'));
  app.use('/api/invoices', require('./routes/invoices'));
}
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/attendance', require('./routes/attendance'));
app.use('/api/agreements', require('./routes/agreements'));
app.use('/api/contact', contactRoutes);
app.use('/api/broadcasts', broadcastRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/kpis', kpiRoutes);
app.use('/api/monthly-reports', require('./routes/monthlyReports'));
app.use('/api/goals', require('./routes/goals'));
app.use('/api/client-kpis', require('./routes/clientKpis'));
app.use('/api/documents', require('./routes/documents'));
app.use('/api/team', require('./routes/team'));
app.use('/api/integrations', require('./routes/integrations'));
// Secret-authenticated (CRON_SECRET), not session-authenticated: called by the GitHub Actions schedulers. Broadcasts and
// the Trello sync run on in-app schedulers; their /api/cron endpoints stay as manual triggers.
app.use('/api/cron', cronRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Flare Technologies CRM API is running',
    timestamp: new Date().toISOString()
  });
});

// MCP door: separate login, allowlist and audit. Off unless MCP_ENABLED=true (answers 503).
app.use('/api/mcp/v1', require('./mcp').router);

// API 404 — handle unknown /api/* before falling through to static
app.use('/api', notFound);

// Production: serve CRM SPA at /admin/*
if (process.env.NODE_ENV === 'production') {
  const crmBuildPath = path.join(__dirname, '..', 'frontend', 'build');

  // CRM static assets (already prefixed with /admin because of base:/admin)
  app.use('/admin', express.static(crmBuildPath));
  // SPA fallback for client-side routing
  app.get('/admin/*', (req, res) => {
    res.sendFile(path.join(crmBuildPath, 'index.html'));
  });
  app.get('/', (req, res) => res.redirect('/admin'));
}

// Error handling
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5002;

const server = app.listen(PORT, () => {
  console.log(`Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (err, promise) => {
  console.error(`Error: ${err.message}`);
  server.close(() => process.exit(1));
});

// the listener is exposed so tests can shut the real app down cleanly
app.server = server;

module.exports = app;
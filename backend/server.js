const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
require('dotenv').config();

const connectDB = require('./config/db');
const { errorHandler, notFound } = require('./middleware/errorHandler');

// Route files
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const serviceRoutes = require('./routes/services');
const leadRoutes = require('./routes/leads');
const clientRoutes = require('./routes/clients');
const projectRoutes = require('./routes/projects');
const quoteRoutes = require('./routes/quotes');
const invoiceRoutes = require('./routes/invoices');
const dashboardRoutes = require('./routes/dashboard');
const reportRoutes = require('./routes/reports');
const adminRoutes = require('./routes/admin');
const expenseRoutes = require('./routes/expenses');
const contactRoutes = require('./routes/contact');

// Connect to database
connectDB();

const app = express();

// Security middleware
app.use(helmet());

// CORS
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000')
  .split(',')
  .map(url => url.trim());

app.use(cors({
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
}));

// Body parser
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Static files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Mount routers
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/services', serviceRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/quotes', quoteRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/contact', contactRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Flare Technologies CRM API is running',
    timestamp: new Date().toISOString()
  });
});

// API 404 — handle unknown /api/* before falling through to static
app.use('/api', notFound);

// Production: serve CRM SPA at /admin/* and website static at /*
if (process.env.NODE_ENV === 'production') {
  const crmBuildPath = path.join(__dirname, '..', 'crm', 'build');
  const websiteOutPath = path.join(__dirname, '..', 'website', 'out');

  // CRM static assets (already prefixed with /admin because of homepage:/admin)
  app.use('/admin', express.static(crmBuildPath));
  // SPA fallback for client-side routing
  app.get('/admin/*', (req, res) => {
    res.sendFile(path.join(crmBuildPath, 'index.html'));
  });

  // Website static export (Next.js out/).
  // Next exports flat .html files (e.g. team.html) AND empty route dirs (team/
  // containing only metadata .txt files), so a naive express.static would
  // resolve the dir and never reach the .html. We try <path>.html first,
  // then fall through to express.static for real assets (/_next/*, images, etc).
  const fs = require('fs');
  app.get(/^\/(?!api|admin|_next).*/, (req, res, next) => {
    let rel = req.path.replace(/\/+$/, '') || '/index';
    // Skip requests that look like assets (have an extension)
    if (path.extname(rel)) return next();
    const candidate = path.join(websiteOutPath, `${rel}.html`);
    fs.access(candidate, fs.constants.F_OK, (err) => {
      if (err) return next();
      res.sendFile(candidate);
    });
  });
  app.use(express.static(websiteOutPath, { redirect: false }));
  // Website fallback — serve 404 page if it exists
  app.get('*', (req, res) => {
    const notFoundFile = path.join(websiteOutPath, '404.html');
    res.status(404).sendFile(notFoundFile, (err) => {
      if (err) res.status(404).send('Not found');
    });
  });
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

module.exports = app;

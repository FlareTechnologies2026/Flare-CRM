// Custom error class
class AppError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith('4') ? 'fail' : 'error';
    this.isOperational = true;

    Error.captureStackTrace(this, this.constructor);
  }
}

// Async handler wrapper
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Error handler middleware
const errorHandler = (err, req, res, next) => {
  let error = { ...err };
  error.message = err.message;

  // Log method, path, and message in all environments (no full stack in production logs)
  // Unknown routes are mostly internet scanners probing for .env/.git files; skip them
  // outside development so real errors stay visible in the container logs behind the reverse proxy (Caddy on AWS).
  const quiet = err.isRouteNotFound && process.env.NODE_ENV !== 'development';
  if (!quiet) {
    console.error(`[${req.method}] ${req.originalUrl} — ${err.message}`);
  }
  if (process.env.NODE_ENV === 'development') {
    console.error(err.stack);
  }

  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    const message = 'Resource not found';
    error = new AppError(message, 404);
  }

  // Two writers changed the same card array at once
  if (err.name === 'VersionError') {
    error = new AppError('This card was changed by someone else. Refresh and try again.', 409);
  }

  // Mongoose duplicate key
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue)[0];
    const message = `Duplicate value entered for ${field} field`;
    error = new AppError(message, 400);
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map(val => val.message);
    const message = messages.join('. ');
    error = new AppError(message, 400);
  }

  // Multer upload errors (e.g. file too large)
  if (err.name === 'MulterError') {
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Receipt must be under 2 MB'
      : err.message;
    error = new AppError(message, 400);
  }

  if (err.message === 'Receipt must be a PDF, JPG or PNG file') {
    error = new AppError(err.message, 400);
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    const message = 'Invalid token. Please log in again';
    error = new AppError(message, 401);
  }

  if (err.name === 'TokenExpiredError') {
    const message = 'Your token has expired. Please log in again';
    error = new AppError(message, 401);
  }

  const statusCode = error.statusCode || 500;
  // In production an unexpected server error (database driver, TypeError...) never shows its internal message.
  // Errors we raise on purpose (AppError) keep their message.
  const hideMessage = process.env.NODE_ENV === 'production' && statusCode >= 500 && !error.isOperational;

  res.status(statusCode).json({
    success: false,
    message: hideMessage ? 'Something went wrong on our side. Please try again later.' : (error.message || 'Server Error'),
    ...(error.errorCode && { code: error.errorCode }),
    ...(Array.isArray(error.errors) && { errors: error.errors }),
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
};

// Not found handler
const notFound = (req, res, next) => {
  const error = new AppError(`Route ${req.originalUrl} not found`, 404);
  error.isRouteNotFound = true;
  next(error);
};

module.exports = {
  AppError,
  asyncHandler,
  errorHandler,
  notFound
};

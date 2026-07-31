const AuditLog = require('../models/AuditLog');

// Audit logging middleware factory
const auditLog = (action, entity) => {
  return async (req, res, next) => {
    // Store original json function
    const originalJson = res.json;

    // Override json function
    res.json = function(data) {
      // Only log successful operations
      if (data.success !== false && res.statusCode < 400) {
        const logData = {
          user: req.user?._id,
          action,
          entity,
          entityId: req.params.id || data.data?._id,
          description: generateDescription(action, entity, req, data),
          metadata: {
            method: req.method,
            path: req.originalUrl,
            query: req.query,
            body: sanitizeBody(req.body)
          },
          ipAddress: req.ip || req.connection.remoteAddress,
          userAgent: req.get('User-Agent')
        };

        // Log asynchronously (don't wait)
        AuditLog.log(logData).catch(console.error);
      }

      // Call original json function
      return originalJson.call(this, data);
    };

    next();
  };
};

// Generate human-readable description
function generateDescription(action, entity, req, data) {
  const entityName = data.data?.name || data.data?.companyName ||
                     data.data?.title || data.data?.email ||
                     data.data?.fullName || req.params.id || 'record';

  const actionDescriptions = {
    create: `Created ${entity}: ${entityName}`,
    read: `Viewed ${entity}: ${entityName}`,
    update: `Updated ${entity}: ${entityName}`,
    delete: `Deleted ${entity}: ${entityName}`,
    login: 'User logged in',
    logout: 'User logged out',
    failed_login: 'Failed login attempt',
    export: `Exported ${entity} data`,
    import: `Imported ${entity} data`,
    status_change: `Changed status of ${entity}: ${entityName}`,
    assignment_change: `Changed assignment of ${entity}: ${entityName}`,
    email_sent: `Sent email for ${entity}: ${entityName}`,
    pdf_generated: `Generated PDF for ${entity}: ${entityName}`
  };

  return actionDescriptions[action] || `${action} on ${entity}`;
}

// Sanitize request body to remove sensitive data
function sanitizeBody(body) {
  if (!body) return null;

  const sanitized = { ...body };
  const sensitiveFields = ['password', 'currentPassword', 'newPassword', 'token', 'signature'];

  sensitiveFields.forEach(field => {
    if (sanitized[field]) {
      sanitized[field] = '[REDACTED]';
    }
  });

  return sanitized;
}

// Log with changes tracking
const auditLogWithChanges = (action, entity) => {
  return async (req, res, next) => {
    // Store the original data for update operations
    if (action === 'update' && req.params.id) {
      try {
        const Model = require(`../models/${capitalize(entity)}`);
        const original = await Model.findById(req.params.id).lean();
        req.originalData = original;
      } catch (error) {
        // Model not found or error, continue without original data
      }
    }

    const originalJson = res.json;

    res.json = function(data) {
      if (data.success !== false && res.statusCode < 400) {
        const logData = {
          user: req.user?._id,
          action,
          entity,
          entityId: req.params.id || data.data?._id,
          description: generateDescription(action, entity, req, data),
          changes: action === 'update' ? {
            before: req.originalData,
            after: data.data
          } : undefined,
          metadata: {
            method: req.method,
            path: req.originalUrl
          },
          ipAddress: req.ip,
          userAgent: req.get('User-Agent')
        };

        AuditLog.log(logData).catch(console.error);
      }

      return originalJson.call(this, data);
    };

    next();
  };
};

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

module.exports = {
  auditLog,
  auditLogWithChanges
};

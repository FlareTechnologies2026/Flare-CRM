const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  action: {
    type: String,
    required: true,
    enum: [
      'create', 'read', 'update', 'delete',
      'login', 'logout', 'failed_login',
      'export', 'import',
      'status_change', 'assignment_change',
      'email_sent', 'pdf_generated'
    ]
  },
  entity: {
    type: String,
    required: true,
    enum: ['user', 'lead', 'client', 'project', 'quote', 'invoice', 'service', 'settings', 'auth', 'expense', 'broadcast', 'investor', 'kpi', 'role', 'jobrole', 'board', 'card', 'leave', 'agreement', 'attendance']
  },
  entityId: {
    type: mongoose.Schema.Types.ObjectId
  },
  description: {
    type: String,
    required: true
  },
  changes: {
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed
  },
  ipAddress: {
    type: String
  },
  userAgent: {
    type: String
  }
}, {
  timestamps: true
});

// Index for efficient querying
auditLogSchema.index({ user: 1, createdAt: -1 });
auditLogSchema.index({ entity: 1, entityId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: -1 });

// Static method to log action
auditLogSchema.statics.log = async function(data) {
  try {
    // Entries written while serving an MCP request are marked, so the audit trail shows who acted through MCP.
    const via = require('../utils/requestContext').get();
    if (via) data = { ...data, metadata: { ...(data.metadata || {}), via: via.via, mcpCredentialId: via.credentialId } };
    return await this.create(data);
  } catch (error) {
    console.error('Audit log error:', error);
  }
};

module.exports = mongoose.model('AuditLog', auditLogSchema);

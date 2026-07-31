const mongoose = require('mongoose');

const emailTemplateSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Template name is required'],
    unique: true,
    trim: true
  },
  slug: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  subject: {
    type: String,
    required: [true, 'Email subject is required'],
    trim: true
  },
  body: {
    type: String,
    required: [true, 'Email body is required']
  },
  category: {
    type: String,
    enum: ['lead', 'client', 'project', 'quote', 'invoice', 'notification', 'system', 'marketing'],
    default: 'notification'
  },
  variables: [{
    name: { type: String, trim: true },
    description: { type: String, trim: true },
    defaultValue: { type: String }
  }],
  isActive: {
    type: Boolean,
    default: true
  },
  isSystem: {
    type: Boolean,
    default: false
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

// Pre-save middleware to generate slug
emailTemplateSchema.pre('save', function(next) {
  if (this.isModified('name') && !this.slug) {
    this.slug = this.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  }
  next();
});

// Method to render template with variables
emailTemplateSchema.methods.render = function(data) {
  let subject = this.subject;
  let body = this.body;

  // Replace variables in subject and body
  Object.keys(data).forEach(key => {
    const regex = new RegExp(`{{\\s*${key}\\s*}}`, 'g');
    subject = subject.replace(regex, data[key] || '');
    body = body.replace(regex, data[key] || '');
  });

  // Replace any remaining variables with their default values
  this.variables.forEach(v => {
    const regex = new RegExp(`{{\\s*${v.name}\\s*}}`, 'g');
    subject = subject.replace(regex, v.defaultValue || '');
    body = body.replace(regex, v.defaultValue || '');
  });

  return { subject, body };
};

module.exports = mongoose.model('EmailTemplate', emailTemplateSchema);

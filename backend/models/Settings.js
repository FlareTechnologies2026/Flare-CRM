const mongoose = require('mongoose');

const settingsSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  value: {
    type: mongoose.Schema.Types.Mixed,
    required: true
  },
  category: {
    type: String,
    enum: ['general', 'email', 'invoice', 'quote', 'branding', 'notifications', 'integrations'],
    default: 'general'
  },
  description: {
    type: String,
    trim: true
  },
  isPublic: {
    type: Boolean,
    default: false
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

// Static method to get setting value
settingsSchema.statics.getValue = async function(key, defaultValue = null) {
  const setting = await this.findOne({ key });
  return setting ? setting.value : defaultValue;
};

// Static method to set setting value
settingsSchema.statics.setValue = async function(key, value, userId = null) {
  return await this.findOneAndUpdate(
    { key },
    { value, updatedBy: userId },
    { upsert: true, new: true }
  );
};

// Static method to get all settings in a category
settingsSchema.statics.getByCategory = async function(category) {
  const settings = await this.find({ category });
  const result = {};
  settings.forEach(s => {
    result[s.key] = s.value;
  });
  return result;
};

// Static method to get all public settings
settingsSchema.statics.getPublicSettings = async function() {
  const settings = await this.find({ isPublic: true });
  const result = {};
  settings.forEach(s => {
    result[s.key] = s.value;
  });
  return result;
};

module.exports = mongoose.model('Settings', settingsSchema);

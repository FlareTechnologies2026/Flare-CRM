const mongoose = require('mongoose');

const credentialSchema = new mongoose.Schema({
  credentialFolder: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'CredentialFolder',
    required: true
  },
  identifier: {
    type: String,
    required: [true, 'Identifier is required'],
    trim: true
  },
  // Plain text by design — must be retrievable (not a login hash).
  password: {
    type: String,
    required: [true, 'Password is required']
  }
}, {
  timestamps: true
});

credentialSchema.index({ credentialFolder: 1 });

module.exports = mongoose.model('Credential', credentialSchema);

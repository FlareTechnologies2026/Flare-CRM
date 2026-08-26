const mongoose = require('mongoose');

const credentialFolderSchema = new mongoose.Schema({
  client: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client',
    required: true
  },
  name: {
    type: String,
    required: [true, 'Folder name is required'],
    trim: true
  }
}, {
  timestamps: true
});

credentialFolderSchema.index({ client: 1 });

module.exports = mongoose.model('CredentialFolder', credentialFolderSchema);

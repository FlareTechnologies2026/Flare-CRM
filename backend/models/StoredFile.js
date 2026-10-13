const mongoose = require('mongoose');

// The bytes of one stored file (Mongo storage driver only). Documentation entries on a Lead or Client hold the
// small metadata and the `key`; nothing outside services/fileStorage reads this collection.
// Every query that isn't reading the bytes must use .select('-data').
const storedFileSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  contentType: { type: String, required: true },
  size: { type: Number, required: true },
  sha256: { type: String, required: true },
  data: { type: Buffer, required: true },
  // Set when no entry references the file any more; the purge job removes it after a grace period.
  deletedAt: { type: Date, default: null, index: true }
}, { timestamps: { createdAt: true, updatedAt: false } });

module.exports = mongoose.model('StoredFile', storedFileSchema);

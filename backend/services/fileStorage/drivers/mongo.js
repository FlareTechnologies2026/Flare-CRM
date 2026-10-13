const { Readable } = require('stream');
const StoredFile = require('../../../models/StoredFile');

// The only driver for now. Bytes live in the `storedfiles` collection.
module.exports = {
  name: 'mongo',

  async put({ key, buffer, contentType, sha256 }) {
    await StoredFile.create({ key, contentType, size: buffer.length, sha256, data: buffer });
  },

  // Returns { stream, size, contentType, sha256, buffer } or null when the key is unknown.
  async get(key) {
    const doc = await StoredFile.findOne({ key });
    if (!doc) return null;
    return { stream: Readable.from(doc.data), buffer: doc.data, size: doc.size, contentType: doc.contentType, sha256: doc.sha256 };
  },

  async exists(key) {
    return !!(await StoredFile.exists({ key }));
  },

  async remove(key) {
    await StoredFile.deleteOne({ key });
  },

  async usage() {
    const [row] = await StoredFile.aggregate([
      { $match: { deletedAt: null } },
      { $group: { _id: null, bytes: { $sum: '$size' }, files: { $sum: 1 } } }
    ]);
    return { bytes: row?.bytes || 0, files: row?.files || 0 };
  },

  // Soft-delete bookkeeping used by the delete flow and the purge job.
  async markDeleted(keys) {
    if (!keys.length) return;
    await StoredFile.updateMany({ key: { $in: keys }, deletedAt: null }, { $set: { deletedAt: new Date() } });
  },

  async unmarkDeleted(keys) {
    if (!keys.length) return;
    await StoredFile.updateMany({ key: { $in: keys } }, { $set: { deletedAt: null } });
  },

  async listDeletedBefore(cutoff) {
    return StoredFile.find({ deletedAt: { $ne: null, $lte: cutoff } }).select('-data').lean();
  },

  async listAll() {
    return StoredFile.find().select('-data').lean();
  }
};

const mongoose = require('mongoose');

// The bytes of one attached file. Metadata (name/size/type) is mirrored on
// Broadcast.attachments so lists never load file data.
const broadcastAttachmentSchema = new mongoose.Schema({
  broadcast: { type: mongoose.Schema.Types.ObjectId, ref: 'Broadcast', required: true, index: true },
  filename: { type: String, required: true, maxlength: 100 },
  contentType: { type: String, required: true },
  size: { type: Number, required: true },
  data: { type: Buffer, required: true }
}, { timestamps: { createdAt: true, updatedAt: false } });

module.exports = mongoose.model('BroadcastAttachment', broadcastAttachmentSchema);

const mongoose = require('mongoose');

// Where an uploaded file lives. Only metadata: the bytes are owned by services/fileStorage.
const documentFileSchema = new mongoose.Schema({
  driver: { type: String, required: true },          // 'mongo' now; later e.g. 'r2'
  key: { type: String, required: true },
  filename: { type: String, required: true },
  contentType: { type: String, required: true },
  size: { type: Number, required: true },
  sha256: { type: String, required: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  uploadedByName: { type: String },
  uploadedAt: { type: Date }
}, { _id: false });

const isLink = function () { return this.kind !== 'file'; };

// An entry in "Documentation and Links": shared by Client and Lead. Either a link (Drive etc.) or an uploaded
// file. Entries created before files existed have no `kind` and are links.
const documentationSchema = new mongoose.Schema({
  kind: {
    type: String,
    enum: ['link', 'file'],
    default: 'link'
  },
  title: {
    type: String,
    required: [true, 'File title is required'],
    trim: true,
    maxlength: [100, 'File title cannot exceed 100 characters']
  },
  driveLink: {
    type: String,
    required: [isLink, 'Drive link is required'],
    trim: true,
    maxlength: [2000, 'Drive link is too long'],
    validate: {
      validator: (v) => /^https?:\/\/\S+$/i.test(v),
      message: 'Drive link must be a valid http(s) URL'
    }
  },
  description: {
    type: String,
    trim: true,
    default: '',
    maxlength: [50, 'Description cannot exceed 50 characters']
  },
  // On a lead: the (single) proposal PDF. Set by the server only.
  isProposal: { type: Boolean, default: undefined },
  file: {
    type: documentFileSchema,
    default: undefined,
    required: [function () { return this.kind === 'file'; }, 'File details are required']
  }
}, { timestamps: true });

module.exports = documentationSchema;

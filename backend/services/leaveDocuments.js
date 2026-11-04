// Supporting documents for longer leave (medical proof, emergency papers). Reuses the shared file storage, size limit and
// capacity guard of the Lead/Client documents; only the accepted types differ (PDF plus JPEG/PNG: proof is often a photo).
// The bytes are checked (magic numbers), never the client-supplied type. Importing this file has no side effects.
const multer = require('multer');
const { AppError } = require('../middleware/errorHandler');
const { cleanFilename } = require('../utils/broadcastAttachments');
const { limits, formatMB } = require('../utils/documentLimits');
const fileStorage = require('./fileStorage');
const { assertCapacity } = require('./documentFiles');

const MAX_FILES = 3;
const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'];
const TYPES = {
  pdf: { contentType: 'application/pdf', ext: /\.pdf$/i, suffix: '.pdf' },
  jpeg: { contentType: 'image/jpeg', ext: /\.jpe?g$/i, suffix: '.jpg' },
  png: { contentType: 'image/png', ext: /\.png$/i, suffix: '.png' }
};

const startsWith = (b, bytes) => bytes.every((v, i) => b[i] === v);
function sniff(buffer) {
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  return null;
}

const bad = (message, code = 'DOCUMENT_INVALID', status = 400) => {
  const err = new AppError(message, status);
  err.errorCode = code;
  return err;
};

// Multer middleware for the "documents" field. A request that is not multipart (plain JSON) passes straight through.
const receiveDocuments = (req, res, next) => {
  const upload = multer({
    storage: multer.memoryStorage(),
    fileFilter: (r, file, cb) => (ALLOWED_MIME.includes(file.mimetype) ? cb(null, true) : cb(bad('Only PDF, JPG or PNG files can be attached.'))),
    limits: { fileSize: limits().maxFileBytes, files: MAX_FILES, fields: 20 }
  }).array('documents', MAX_FILES);
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.name === 'MulterError') {
      if (err.code === 'LIMIT_FILE_SIZE') return next(bad(`Each file must be ${formatMB(limits().maxFileBytes)} or smaller.`, 'DOCUMENT_INVALID', 413));
      return next(bad(`Attach up to ${MAX_FILES} files in the "documents" field.`));
    }
    next(err);
  });
};

// Authoritative checks on the received files. Returns [{ buffer, filename, contentType }].
function check(files) {
  if (files.length > MAX_FILES) throw bad(`Attach at most ${MAX_FILES} files.`);
  return files.map((file) => {
    if (!file.buffer || file.buffer.length === 0) throw bad('One of the files is empty.');
    const type = sniff(file.buffer);
    if (!type) throw bad('Only real PDF, JPG or PNG files can be attached.');
    let filename = cleanFilename(file.originalname || '') || `document${TYPES[type].suffix}`;
    if (!TYPES[type].ext.test(filename)) filename = `${filename}${TYPES[type].suffix}`.slice(-100);
    return { buffer: file.buffer, filename, contentType: TYPES[type].contentType };
  });
}

// Stores the files and returns the entries to put on the leave. Removes anything already stored if one of them fails.
async function store(checked, { user, kind }) {
  await assertCapacity(checked.reduce((s, f) => s + f.buffer.length, 0));
  const entries = [];
  try {
    for (const file of checked) {
      const saved = await fileStorage.save({ buffer: file.buffer, contentType: file.contentType });
      entries.push({
        kind,
        file: { driver: saved.driver, key: saved.key, filename: file.filename, contentType: file.contentType, size: saved.size, sha256: saved.sha256 },
        uploadedBy: user._id,
        uploadedAt: new Date()
      });
    }
  } catch (err) {
    await discard(entries);
    throw err;
  }
  return entries;
}

// Best-effort removal of files stored for a leave that was never created.
async function discard(entries) {
  for (const entry of entries) {
    try { await fileStorage.remove({ driver: entry.file.driver, key: entry.file.key }); } catch (err) { console.error('[leaves] could not remove an unused document:', err.message); }
  }
}

const kindFor = (reasonCategory) => (reasonCategory === 'serious_health' ? 'medical' : reasonCategory === 'emergency' ? 'emergency' : 'other');

module.exports = { MAX_FILES, receiveDocuments, check, store, discard, kindFor, sniff };

// Shared by the Lead and Client documentation controllers: PDF upload checks, capacity guard, download, and
// deferred deletion. Bytes are only ever handled through services/fileStorage.
const multer = require('multer');
const mongoose = require('mongoose');
const { AppError } = require('../middleware/errorHandler');
const { cleanFilename } = require('../utils/broadcastAttachments');
const { limits, formatMB } = require('../utils/documentLimits');
const fileStorage = require('./fileStorage');

const pdfOnly = (req, file, cb) => {
  if (file.mimetype === 'application/pdf') return cb(null, true);
  cb(new AppError('Only PDF files can be uploaded', 400));
};

// Multer middleware for field "file", with its errors turned into readable AppErrors.
// The size limit is read per request so env changes (and tests) apply without a restart.
const receivePdf = (req, res, next) => {
  const single = multer({ storage: multer.memoryStorage(), fileFilter: pdfOnly, limits: { fileSize: limits().maxFileBytes, files: 1, fields: 5 } }).single('file');
  single(req, res, (err) => {
    if (!err) return next();
    if (err.name === 'MulterError') {
      if (err.code === 'LIMIT_FILE_SIZE') return next(new AppError(`The PDF must be ${formatMB(limits().maxFileBytes)} or smaller`, 413));
      return next(new AppError('Upload a single PDF file in the "file" field', 400));
    }
    next(err);
  });
};

// Authoritative checks on the received file. Returns { buffer, filename }.
function checkUpload(file) {
  if (!file) throw new AppError('Choose a PDF file to upload', 400);
  if (!file.buffer || file.buffer.length === 0) throw new AppError('The file is empty', 400);
  // The mimetype is client-supplied, so also verify the bytes really are a PDF.
  if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new AppError('The file is not a valid PDF', 400);
  let filename = cleanFilename(file.originalname || '') || 'document.pdf';
  if (!/\.pdf$/i.test(filename)) filename = `${filename}.pdf`.slice(-100);
  return { buffer: file.buffer, filename };
}

let statsWarned = false;
async function databaseSize() {
  try {
    const s = await mongoose.connection.db.stats();
    return Math.max(s.storageSize || 0, s.dataSize || 0);
  } catch (err) {
    if (!statsWarned) {
      statsWarned = true;
      console.warn('[documents] db.stats() is not available; relying on the storage quota alone:', err.message);
    }
    return null;
  }
}

// Throws 413 when the file would exceed the quota or the database is nearly full.
async function assertCapacity(size) {
  const lim = limits();
  const { bytes } = await fileStorage.usage();
  if (bytes + size > lim.quotaBytes) {
    throw new AppError(`Document storage is full (${formatMB(bytes)} of ${formatMB(lim.quotaBytes)} used). Remove old files or ask an admin.`, 413);
  }
  const dbBytes = await databaseSize();
  if (dbBytes !== null && dbBytes >= lim.dbCeilingBytes) {
    throw new AppError('The database is nearly full, so uploads are paused. Ask an admin.', 413);
  }
}

const isFileEntry = (entry) => entry && entry.kind === 'file' && entry.file;

const fileCount = (documentation) => documentation.filter(isFileEntry).length;

// Stores the bytes and returns the entry to push. The caller must call fileStorage.remove on its file if saving fails.
async function storeEntry({ file, title, description, user }) {
  const stored = await fileStorage.save({ buffer: file.buffer, contentType: 'application/pdf' });
  const entry = {
    kind: 'file',
    title,
    description,
    file: {
      driver: stored.driver,
      key: stored.key,
      filename: file.filename,
      contentType: 'application/pdf',
      size: stored.size,
      sha256: stored.sha256,
      uploadedBy: user._id,
      uploadedByName: `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      uploadedAt: new Date()
    }
  };
  return { entry, stored };
}

// Streams an entry's file with safe download headers.
async function sendEntryFile(req, res, entry) {
  if (!isFileEntry(entry)) throw new AppError('Documentation entry not found', 404);
  const { stream, size } = await fileStorage.open({ driver: entry.file.driver, key: entry.file.key });
  const inline = req.query.disposition === 'inline';
  const name = entry.file.filename;
  res.set({
    'Content-Type': entry.file.contentType,
    'Content-Length': String(size),
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store'
  });
  stream.pipe(res);
}

const refsOf = (documentation) => documentation.filter(isFileEntry).map((e) => ({ driver: e.file.driver, key: e.file.key }));

// Flags the files behind these entries for the purge job instead of deleting their bytes.
const markEntriesDeleted = (documentation) => fileStorage.markDeleted(refsOf(documentation));

module.exports = { receivePdf, checkUpload, assertCapacity, isFileEntry, fileCount, storeEntry, sendEntryFile, markEntriesDeleted };

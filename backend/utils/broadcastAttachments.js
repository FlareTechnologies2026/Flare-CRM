// Server-side (authoritative) checks for broadcast attachments. The browser pre-checks the same rules
// for friendlier errors, but nothing it sends is trusted.

const MAX_ATTACHMENT_BYTES = 400 * 1024; // 400 KB per file
const MAX_ATTACHMENTS = 5;

// Plain documents and images only. Anything executable or scriptable (exe, js, html, svg, zip...) is deliberately absent.
const ATTACHMENT_TYPES = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

const ATTACHMENT_EXTENSIONS_LABEL = 'PDF, images, Word, Excel, PowerPoint, TXT or CSV';

const extensionOf = (filename) => {
  const i = filename.lastIndexOf('.');
  return i < 0 ? '' : filename.slice(i + 1).toLowerCase();
};

// Strips any path, control characters and characters that are unsafe in headers or file systems.
function cleanFilename(raw) {
  const base = String(raw).split(/[\\/]/).pop() || '';
  return base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(-100);
}

const formatBytes = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`);

function attachmentProblem(filename, size) {
  const name = cleanFilename(filename);
  if (!name) return 'This file needs a name';
  if (!ATTACHMENT_TYPES[extensionOf(name)]) return `"${name}" isn't an allowed file type. Allowed: ${ATTACHMENT_EXTENSIONS_LABEL}.`;
  if (size <= 0) return `"${name}" is empty`;
  if (size > MAX_ATTACHMENT_BYTES) return `"${name}" is ${formatBytes(size)}. Each file must be ${formatBytes(MAX_ATTACHMENT_BYTES)} or smaller.`;
  return null;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const startsWith = (b, bytes, at = 0) => bytes.every((v, i) => b[at + i] === v);

// Does the file's content match what its extension claims? (An .exe renamed to .pdf must not get through.)
function contentMatches(ext, b) {
  switch (ext) {
    case 'pdf': return b.subarray(0, 1024).includes('%PDF-');
    case 'png': return startsWith(b, [0x89, 0x50, 0x4e, 0x47]);
    case 'jpg':
    case 'jpeg': return startsWith(b, [0xff, 0xd8, 0xff]);
    case 'gif': return startsWith(b, [0x47, 0x49, 0x46, 0x38]);
    case 'webp': return startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8);
    case 'docx':
    case 'xlsx':
    case 'pptx': return startsWith(b, [0x50, 0x4b, 0x03, 0x04]);
    case 'doc':
    case 'xls':
    case 'ppt': return startsWith(b, [0xd0, 0xcf, 0x11, 0xe0]);
    case 'txt':
    case 'csv': return !b.subarray(0, 8192).includes(0) && !startsWith(b, [0x4d, 0x5a]); // no NUL bytes, not a Windows executable
    default: return false;
  }
}

function reject(message) {
  const err = new Error(message);
  err.statusCode = 400;
  err.isOperational = true;
  err.errors = [{ field: 'attachments', message }];
  throw err;
}

// Authoritative check of one uploaded file (name, type, size, real content). Throws a 400 describing the first problem.
function decodeUpload(upload) {
  const filename = cleanFilename(upload.filename);
  const raw = String(upload.data).replace(/^data:[^,]*;base64,/, '');
  if (!BASE64.test(raw)) reject(`"${filename || 'This file'}" could not be read. Please attach it again.`);
  const data = Buffer.from(raw, 'base64');
  const problem = attachmentProblem(filename, data.length);
  if (problem) reject(problem);
  const ext = extensionOf(filename);
  if (!contentMatches(ext, data)) reject(`"${filename}" doesn't look like a real .${ext} file.`);
  return { filename, contentType: ATTACHMENT_TYPES[ext], size: data.length, data };
}

module.exports = { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, ATTACHMENT_TYPES, decodeUpload, cleanFilename };

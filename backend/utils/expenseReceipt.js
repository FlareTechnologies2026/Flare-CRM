// Receipt (proof of expense) rules. The file type is decided from the file's own first bytes; the type the browser
// claims is never trusted. No dependencies.
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024; // 2 MB (about 2.7 MB as base64, far below Mongo's 16 MB document limit)

const SIGNATURES = [
  { contentType: 'application/pdf', ext: 'pdf', test: (b) => b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { contentType: 'image/jpeg', ext: 'jpg', test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    contentType: 'image/png',
    ext: 'png',
    test: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  }
];

const ALLOWED_CLIENT_TYPES = SIGNATURES.map((s) => s.contentType);

// { contentType, ext } for an allowed file, or null.
function detectReceiptType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  const hit = SIGNATURES.find((s) => s.test(buffer));
  return hit ? { contentType: hit.contentType, ext: hit.ext } : null;
}

// A safe download name: no path parts, quotes or control characters, with the extension of the real type.
function safeFilename(original, ext) {
  const base = String(original || 'receipt').replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '').replace(/[^\w\- ]+/g, '').trim().slice(0, 80);
  return `${base || 'receipt'}.${ext}`;
}

module.exports = { MAX_RECEIPT_BYTES, ALLOWED_CLIENT_TYPES, detectReceiptType, safeFilename };

// Limits for PDF files in "Documentation and Links". Read on every call so tests and env changes apply immediately.
// The database is the MongoDB Atlas free tier (512 MB shared with all CRM data), hence the quota and ceiling.

const MB = 1024 * 1024;
const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

const limits = () => ({
  maxFileBytes: Math.floor(num('DOCUMENT_MAX_MB', 1) * MB),
  maxPerRecord: Math.floor(num('DOCUMENT_MAX_PER_RECORD', 10)),
  quotaBytes: Math.floor(num('DOCUMENT_STORAGE_QUOTA_MB', 150) * MB),
  dbCeilingBytes: Math.floor(num('DOCUMENT_DB_CEILING_MB', 430) * MB),
  purgeDays: num('DOCUMENT_PURGE_DAYS', 30)
});

const formatMB = (bytes) => `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;

module.exports = { limits, formatMB, MB };

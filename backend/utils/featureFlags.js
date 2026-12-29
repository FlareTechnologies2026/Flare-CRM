// Feature switches. Quotes and Invoices ("billing") are DISCONNECTED: their code, models and pages stay in the
// project, but nothing mounts their API, nothing reads or writes their data, and the UI doesn't show them.
// To bring them back set ENABLE_BILLING=true on the server (and VITE_ENABLE_BILLING=true when building the frontend).
const BILLING_ENABLED = String(process.env.ENABLE_BILLING || '').toLowerCase() === 'true';

// Clearing old attendance locations (services/attendanceRetention.js). OFF unless the owner approves it: what it clears
// cannot be brought back. Read when asked, so it is never fixed at import.
const locationCleanupEnabled = () => process.env.ATTENDANCE_LOCATION_CLEANUP === 'true';

module.exports = { BILLING_ENABLED, locationCleanupEnabled };

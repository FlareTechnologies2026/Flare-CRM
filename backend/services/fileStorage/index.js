// The one place that touches file bytes. Controllers, models and routes go through this module only.
// New uploads use the driver named by FILE_STORAGE_DRIVER (default 'mongo'); reads and deletes always use the
// driver recorded on the file's metadata, so a future migration can leave files in two backends at once.
const crypto = require('crypto');
const { v4: uuid } = require('uuid');
const { AppError } = require('../../middleware/errorHandler');

const drivers = { mongo: require('./drivers/mongo') };

const defaultDriverName = () => process.env.FILE_STORAGE_DRIVER || 'mongo';

// Fails loudly at startup (see server.js) when the configured driver doesn't exist.
function assertConfigured() {
  const name = defaultDriverName();
  if (!drivers[name]) throw new Error(`FILE_STORAGE_DRIVER "${name}" is not available. Supported: ${Object.keys(drivers).join(', ')}`);
}

const driverFor = (name) => {
  const d = drivers[name];
  if (!d) throw new AppError(`Unknown file storage driver "${name}"`, 500);
  return d;
};

// documents/<yyyy>/<mm>/<uuid>.pdf: a valid S3/R2 object key. Owner ids are deliberately not part of it.
function newKey(now = new Date()) {
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `documents/${now.getUTCFullYear()}/${mm}/${uuid()}.pdf`;
}

const sha256Of = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

async function save({ buffer, contentType }) {
  assertConfigured();
  const driver = driverFor(defaultDriverName());
  const key = newKey();
  const sha256 = sha256Of(buffer);
  await driver.put({ key, buffer, contentType, sha256 });
  return { driver: driver.name, key, size: buffer.length, sha256 };
}

// Returns { stream, size, contentType }. Throws a 404 for a missing file and a 500 when the stored bytes
// no longer match their checksum.
async function open({ driver, key }) {
  const file = await driverFor(driver).get(key);
  if (!file) throw new AppError('File not found', 404);
  if (file.buffer && sha256Of(file.buffer) !== file.sha256) {
    console.error(`[fileStorage] checksum mismatch for ${driver}:${key}`);
    throw new AppError('File is damaged', 500);
  }
  return { stream: file.stream, size: file.size, contentType: file.contentType };
}

async function remove({ driver, key }) {
  await driverFor(driver).remove(key);
}

async function exists({ driver, key }) {
  return driverFor(driver).exists(key);
}

// Bytes and file count of non-deleted files, for the quota guard.
async function usage() {
  const totals = await Promise.all(Object.values(drivers).map((d) => d.usage()));
  return totals.reduce((a, t) => ({ bytes: a.bytes + t.bytes, files: a.files + t.files }), { bytes: 0, files: 0 });
}

// Deferred deletion: files are flagged, then purged by jobs/purgeDeletedFiles.js once the grace period passes.
async function markDeleted(refs) {
  await Promise.all(Object.entries(groupByDriver(refs)).map(([name, keys]) => driverFor(name).markDeleted(keys)));
}

async function unmarkDeleted(refs) {
  await Promise.all(Object.entries(groupByDriver(refs)).map(([name, keys]) => driverFor(name).unmarkDeleted(keys)));
}

function groupByDriver(refs) {
  const out = {};
  for (const r of refs) (out[r.driver] ||= []).push(r.key);
  return out;
}

const listDeletedBefore = async (cutoff) =>
  (await Promise.all(Object.values(drivers).map(async (d) => (await d.listDeletedBefore(cutoff)).map((f) => ({ ...f, driver: d.name }))))).flat();

const listAll = async () =>
  (await Promise.all(Object.values(drivers).map(async (d) => (await d.listAll()).map((f) => ({ ...f, driver: d.name }))))).flat();

module.exports = { save, open, remove, exists, usage, markDeleted, unmarkDeleted, listDeletedBefore, listAll, assertConfigured, sha256Of, driverNames: () => Object.keys(drivers) };

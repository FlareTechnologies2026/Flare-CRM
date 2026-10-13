// Contract every file storage driver must satisfy. Runs against the Mongo driver now; a future R2 driver
// is checked by calling runDriverContract('r2') from its own test file.
// In-memory MongoDB. Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose } = fx;
const fileStorage = require('../services/fileStorage');
const StoredFile = require('../models/StoredFile');

const readAll = async (stream) => {
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  return Buffer.concat(chunks);
};

function runDriverContract(driverName) {
  test(`${driverName} driver: save, exists, open, remove (idempotent)`, async () => {
    process.env.FILE_STORAGE_DRIVER = driverName;
    const buffer = Buffer.from('%PDF-1.4\ncontract test\n%%EOF');
    const saved = await fileStorage.save({ buffer, contentType: 'application/pdf', filename: 'x.pdf' });
    assert.equal(saved.driver, driverName);
    assert.match(saved.key, /^documents\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/);
    assert.equal(saved.size, buffer.length);
    assert.equal(saved.sha256, fileStorage.sha256Of(buffer));

    const ref = { driver: saved.driver, key: saved.key };
    assert.equal(await fileStorage.exists(ref), true);

    const opened = await fileStorage.open(ref);
    assert.equal(opened.size, buffer.length);
    assert.equal(opened.contentType, 'application/pdf');
    const bytes = await readAll(opened.stream);
    assert.deepEqual(bytes, buffer);
    assert.equal(fileStorage.sha256Of(bytes), saved.sha256);

    await fileStorage.remove(ref);
    assert.equal(await fileStorage.exists(ref), false);
    await fileStorage.remove(ref); // removing a missing key is not an error
    await assert.rejects(() => fileStorage.open(ref), (e) => e.statusCode === 404);
  });
}

module.exports = { runDriverContract };

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

runDriverContract('mongo');

test('keys never repeat', async () => {
  const a = await fileStorage.save({ buffer: Buffer.from('%PDF-a'), contentType: 'application/pdf' });
  const b = await fileStorage.save({ buffer: Buffer.from('%PDF-a'), contentType: 'application/pdf' });
  assert.notEqual(a.key, b.key);
});

test('a checksum mismatch is reported as a damaged file, not served', async () => {
  const saved = await fileStorage.save({ buffer: Buffer.from('%PDF-original'), contentType: 'application/pdf' });
  await StoredFile.updateOne({ key: saved.key }, { $set: { data: Buffer.from('%PDF-tampered') } });
  await assert.rejects(() => fileStorage.open({ driver: saved.driver, key: saved.key }), (e) => e.statusCode === 500 && /damaged/.test(e.message));
});

test('an unknown driver is rejected at startup', () => {
  process.env.FILE_STORAGE_DRIVER = 'nope';
  assert.throws(() => fileStorage.assertConfigured(), /not available/);
  process.env.FILE_STORAGE_DRIVER = 'mongo';
});

test('usage ignores files flagged as deleted', async () => {
  await StoredFile.deleteMany({});
  const a = await fileStorage.save({ buffer: Buffer.alloc(100, 1), contentType: 'application/pdf' });
  await fileStorage.save({ buffer: Buffer.alloc(50, 2), contentType: 'application/pdf' });
  assert.deepEqual(await fileStorage.usage(), { bytes: 150, files: 2 });
  await fileStorage.markDeleted([{ driver: a.driver, key: a.key }]);
  assert.deepEqual(await fileStorage.usage(), { bytes: 50, files: 1 });
});

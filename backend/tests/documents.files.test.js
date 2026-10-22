// PDF files in "Documentation and Links": upload, download, edit, remove, purge, conversion to a client.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll } = fx;
const Client = require('../models/Client');
const Lead = require('../models/Lead');
const StoredFile = require('../models/StoredFile');
const AuditLog = require('../models/AuditLog');
const { purgeDeletedFiles } = require('../jobs/purgeDeletedFiles');

let mongod;
let srv;
let base;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/leads', require('../routes/leads'));
  app.use('/api/clients', require('../routes/clients'));
  app.use('/api/documents', require('../routes/documents'));
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await clearAll();
  await Promise.all([Client.deleteMany({}), StoredFile.deleteMany({})]);
  ['DOCUMENT_MAX_MB', 'DOCUMENT_MAX_PER_RECORD', 'DOCUMENT_STORAGE_QUOTA_MB', 'DOCUMENT_DB_CEILING_MB'].forEach((k) => delete process.env[k]);
});

const token = (user) => jwt.sign({ id: user._id }, process.env.JWT_SECRET);
const raw = (method, url, user, body) =>
  fetch(base + url, { method, headers: { authorization: `Bearer ${token(user)}` }, body });
const api = async (method, url, user, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token(user)}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
};

const pdf = (extra = '') => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n${extra}\ntrailer<<>>\n%%EOF`);
const form = ({ buffer = pdf(), name = 'Proposal.pdf', type = 'application/pdf', fields = {} } = {}) => {
  const fd = new FormData();
  if (buffer !== null) fd.append('file', new Blob([buffer], { type }), name);
  Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
  return fd;
};
const upload = async (leadId, user, opts) => {
  const res = await raw('POST', `/leads/${leadId}/documentation/file`, user, form(opts));
  return { status: res.status, body: await res.json() };
};
const editorUser = () => mkUser('e@x.com', { permissions: ['leads.view', 'leads.edit'] });

test('uploads a PDF: 201, entry holds metadata only, bytes land in storedfiles', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  const res = await upload(lead._id, editor, { fields: { description: 'Q4 plan' } });
  assert.equal(res.status, 201);
  const entry = res.body.data[0];
  assert.equal(entry.kind, 'file');
  assert.equal(entry.title, 'Proposal');
  assert.equal(entry.description, 'Q4 plan');
  assert.equal(entry.file.filename, 'Proposal.pdf');
  assert.equal(entry.file.driver, 'mongo');
  assert.equal(entry.driveLink, undefined);
  assert.equal(entry.data, undefined);
  assert.equal(await StoredFile.countDocuments(), 1);
  const audit = await AuditLog.findOne({ entity: 'lead', entityId: lead._id });
  assert.match(audit.description, /Proposal\.pdf/);
});

test('rejects bad uploads', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  assert.equal((await upload(lead._id, editor, { buffer: Buffer.from('MZ not a pdf at all'), name: 'evil.pdf' })).status, 400);
  assert.equal((await upload(lead._id, editor, { type: 'text/plain' })).status, 400);
  assert.equal((await upload(lead._id, editor, { buffer: Buffer.alloc(0) })).status, 400);
  assert.equal((await upload(lead._id, editor, { buffer: null })).status, 400);
  assert.equal((await upload(lead._id, editor, { fields: { description: 'x'.repeat(51) } })).status, 400);
  assert.equal(await StoredFile.countDocuments(), 0);
});

test('over-size is 413, over quota is 413, 11th file is 400', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });

  process.env.DOCUMENT_MAX_MB = '0.001'; // ~1 KB
  const big = await upload(lead._id, editor, { buffer: pdf('x'.repeat(5000)) });
  assert.equal(big.status, 413);
  delete process.env.DOCUMENT_MAX_MB;

  process.env.DOCUMENT_STORAGE_QUOTA_MB = '0.00001'; // ~10 bytes
  const full = await upload(lead._id, editor);
  assert.equal(full.status, 413);
  assert.match(full.body.message, /Document storage is full/);
  delete process.env.DOCUMENT_STORAGE_QUOTA_MB;

  for (let i = 0; i < 10; i += 1) assert.equal((await upload(lead._id, editor, { name: `f${i}.pdf` })).status, 201);
  assert.equal((await upload(lead._id, editor, { name: 'f11.pdf' })).status, 400);
  assert.equal(await StoredFile.countDocuments(), 10);
});

test('upload needs leads.edit', async () => {
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const lead = await mkLead();
  assert.equal((await upload(lead._id, viewer)).status, 403);
});

test('download: right bytes and headers, inline vs attachment, scoping and permissions', async () => {
  const editor = await editorUser();
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const nobody = await mkUser('n@x.com', { permissions: [] });
  const a = await mkLead({ assignedTo: editor._id });
  const b = await mkLead();
  const buffer = pdf('hello');
  const docId = (await upload(a._id, editor, { buffer })).body.data[0]._id;

  const res = await raw('GET', `/leads/${a._id}/documentation/${docId}/file`, viewer);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="Proposal\.pdf"/);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), buffer);

  const inline = await raw('GET', `/leads/${a._id}/documentation/${docId}/file?disposition=inline`, viewer);
  assert.match(inline.headers.get('content-disposition'), /^inline;/);
  await inline.arrayBuffer();

  assert.equal((await raw('GET', `/leads/${a._id}/documentation/${docId}/file`, nobody)).status, 403);
  assert.equal((await raw('GET', `/leads/${b._id}/documentation/${docId}/file`, viewer)).status, 404);

  const link = (await api('POST', `/leads/${a._id}/documentation`, editor, { title: 'L', driveLink: 'https://x.com/a' })).body.data[1]._id;
  assert.equal((await raw('GET', `/leads/${a._id}/documentation/${link}/file`, viewer)).status, 404);
});

test('a damaged stored file is a 500, not served', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  const res = await upload(lead._id, editor);
  await StoredFile.updateOne({}, { $set: { data: Buffer.from('%PDF-tampered') } });
  const dl = await raw('GET', `/leads/${lead._id}/documentation/${res.body.data[0]._id}/file`, editor);
  assert.equal(dl.status, 500);
  assert.match((await dl.json()).message, /damaged/);
});

test('edit: title and description only on a file; legacy link entries (no kind) still work', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  const docId = (await upload(lead._id, editor)).body.data[0]._id;
  const ok = await api('PUT', `/leads/${lead._id}/documentation/${docId}`, editor, { title: 'Renamed', description: 'v2' });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.data[0].title, ok.body.data[0].description, ok.body.data[0].kind], ['Renamed', 'v2', 'file']);
  assert.equal((await api('PUT', `/leads/${lead._id}/documentation/${docId}`, editor, { driveLink: 'https://x.com/a' })).status, 400);

  // an entry written before `kind` existed
  await Lead.collection.updateOne({ _id: lead._id }, { $push: { documentation: { _id: new mongoose.Types.ObjectId(), title: 'Old', driveLink: 'https://old.com/a', description: '' } } });
  const got = await api('GET', `/leads/${lead._id}`, editor);
  const old = got.body.data.documentation.find((d) => d.title === 'Old');
  assert.equal(old.kind, 'link');
  assert.equal((await api('PUT', `/leads/${lead._id}/documentation/${old._id}`, editor, { title: 'Older', driveLink: 'https://old.com/b' })).status, 200);
});

test('remove: entry disappears, bytes are kept but flagged', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  const docId = (await upload(lead._id, editor)).body.data[0]._id;
  const res = await api('DELETE', `/leads/${lead._id}/documentation/${docId}`, editor);
  assert.deepEqual(res.body.data, []);
  const row = await StoredFile.findOne();
  assert.ok(row.deletedAt);
  assert.ok(row.data.length > 0);
  const usage = await api('GET', '/documents/usage', editor);
  assert.equal(usage.body.data.usedBytes, 0);
});

test('purge job: removes old unreferenced rows, keeps young ones and referenced ones', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  const kept = (await upload(lead._id, editor, { name: 'kept.pdf' })).body.data[0];
  const old = (await upload(lead._id, editor, { name: 'old.pdf' })).body.data[1];
  const young = (await upload(lead._id, editor, { name: 'young.pdf' })).body.data[2];
  await api('DELETE', `/leads/${lead._id}/documentation/${old._id}`, editor);
  await api('DELETE', `/leads/${lead._id}/documentation/${young._id}`, editor);
  const longAgo = new Date(Date.now() - 40 * 86400000);
  await StoredFile.updateOne({ key: old.file.key }, { $set: { deletedAt: longAgo } });
  // flagged long ago but still referenced by an entry: must survive
  await StoredFile.updateOne({ key: kept.file.key }, { $set: { deletedAt: longAgo } });

  const result = await purgeDeletedFiles();
  assert.deepEqual(result, { purged: 1, restored: 1 });
  assert.equal(await StoredFile.exists({ key: old.file.key }), null);
  assert.ok(await StoredFile.exists({ key: young.file.key }));
  const keptRow = await StoredFile.findOne({ key: kept.file.key });
  assert.ok(keptRow);
  assert.equal(keptRow.deletedAt, null);
});

test('converting a lead carries files to the client, bytes identical, nothing flagged', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const lead = await mkLead({ company: 'Acme Co', email: 'lee@acme.com', stage: 'won' });
  const buffer = pdf('carried');
  await upload(lead._id, boss, { buffer });

  const res = await api('POST', `/leads/${lead._id}/convert`, boss);
  assert.ok([200, 201].includes(res.status));
  const kept = await Lead.findById(lead._id); // the lead stays, linked to its client
  assert.ok(kept);
  const client = await Client.findOne({ companyName: 'Acme Co' });
  const entry = client.documentation[0];
  assert.equal(entry.kind, 'file');
  assert.equal(entry.file.filename, 'Proposal.pdf');
  assert.equal((await StoredFile.findOne()).deletedAt, null);

  const dl = await raw('GET', `/clients/${client._id}/documentation/${entry._id}/file`, boss);
  assert.equal(dl.status, 200);
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), buffer);

  // a client edit cannot turn the file into a link; removing it flags the file
  assert.equal((await api('PUT', `/clients/${client._id}/documentation/${entry._id}`, boss, { driveLink: 'https://x.com/a' })).status, 400);
  const removed = await api('DELETE', `/clients/${client._id}/documentation/${entry._id}`, boss);
  assert.equal(removed.status, 200);
  assert.ok((await StoredFile.findOne()).deletedAt);
});

test('hard-deleting a lead (superadmin) flags its files; soft delete leaves them alone', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const mgr = await mkUser('m@x.com', { permissions: ['leads.view', 'leads.edit', 'leads.delete'] });
  const hard = await mkLead();
  const soft = await mkLead({ assignedTo: mgr._id });
  await upload(hard._id, boss, { name: 'hard.pdf' });
  await upload(soft._id, mgr, { name: 'soft.pdf' });
  assert.equal((await api('DELETE', `/leads/${soft._id}`, mgr)).status, 200);
  assert.equal(await StoredFile.countDocuments({ deletedAt: null }), 2);
  assert.equal((await api('DELETE', `/leads/${hard._id}`, boss)).status, 200);
  assert.equal(await StoredFile.countDocuments({ deletedAt: { $ne: null } }), 1);
});

test('if the lead cannot be saved after storing, no orphan file remains', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  const original = Lead.prototype.save;
  Lead.prototype.save = async function () { throw new Error('boom'); };
  try {
    const res = await upload(lead._id, editor);
    assert.equal(res.status, 500);
  } finally {
    Lead.prototype.save = original;
  }
  assert.equal(await StoredFile.countDocuments(), 0);
});

test('lead list and detail never include file bytes', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  await upload(lead._id, editor);
  for (const url of ['/leads', `/leads/${lead._id}`]) {
    const res = await raw('GET', url, editor);
    const body = await res.json();
    const lead0 = Array.isArray(body.data) ? body.data[0] : body.data;
    assert.equal(lead0.documentation[0].data, undefined);
    assert.equal(lead0.documentation[0].file.data, undefined);
  }
});

test('usage endpoint reports numbers only', async () => {
  const editor = await editorUser();
  const lead = await mkLead({ assignedTo: editor._id });
  await upload(lead._id, editor);
  const res = await api('GET', '/documents/usage', editor);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.files, 1);
  assert.ok(res.body.data.usedBytes > 0);
  assert.equal(res.body.data.quotaBytes, 150 * 1024 * 1024);
});

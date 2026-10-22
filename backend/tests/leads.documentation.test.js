// "Documentation and Links" on a lead: add, edit, delete, validation, permissions, carried over on conversion.
// In-memory MongoDB. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fx = require('./kpiFixtures');

const { mongoose, mkUser, mkLead, clearAll } = fx;
const Client = require('../models/Client');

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
  app.use(require('../middleware/errorHandler').errorHandler);
  srv = http.createServer(app).listen(0);
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(async () => { srv.close(); await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await clearAll(); await Client.deleteMany({}); });

const api = async (method, url, user, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
};

const LINK = { title: 'Project brief', driveLink: 'https://drive.google.com/file/d/1', description: 'Signed NDA' };

test('add, edit and delete a link; the lead payload carries them', async () => {
  const editor = await mkUser('e@x.com', { permissions: ['leads.view', 'leads.edit'] });
  const lead = await mkLead({ assignedTo: editor._id });

  const added = await api('POST', `/leads/${lead._id}/documentation`, editor, LINK);
  assert.equal(added.status, 201);
  assert.equal(added.body.data.length, 1);
  assert.equal(added.body.data[0].title, 'Project brief');
  const docId = added.body.data[0]._id;

  const edited = await api('PUT', `/leads/${lead._id}/documentation/${docId}`, editor, { title: 'NDA', description: '' });
  assert.equal(edited.status, 200);
  assert.deepEqual([edited.body.data[0].title, edited.body.data[0].driveLink, edited.body.data[0].description], ['NDA', LINK.driveLink, '']);

  const got = await api('GET', `/leads/${lead._id}`, editor);
  assert.equal(got.body.data.documentation.length, 1);

  const removed = await api('DELETE', `/leads/${lead._id}/documentation/${docId}`, editor);
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.data, []);
});

test('validation: title, http(s) link and description length', async () => {
  const editor = await mkUser('e@x.com', { permissions: ['leads.view', 'leads.edit'] });
  const lead = await mkLead({ assignedTo: editor._id });
  const post = (body) => api('POST', `/leads/${lead._id}/documentation`, editor, body);
  assert.equal((await post({ ...LINK, title: '' })).status, 400);
  assert.equal((await post({ ...LINK, driveLink: 'javascript:alert(1)' })).status, 400);
  assert.equal((await post({ ...LINK, driveLink: 'ftp://x.com/a' })).status, 400);
  assert.equal((await post({ ...LINK, description: 'x'.repeat(51) })).status, 400);
  assert.equal((await post({ title: 'No link' })).status, 400);
  assert.equal((await post({ ...LINK, description: 'x'.repeat(50) })).status, 201);
});

test('needs leads.edit; entries are scoped to their own lead; unknown ids are 404', async () => {
  const editor = await mkUser('e@x.com', { permissions: ['leads.view', 'leads.edit'] });
  const viewer = await mkUser('v@x.com', { permissions: ['leads.view'] });
  const a = await mkLead({ assignedTo: editor._id });
  const b = await mkLead({ assignedTo: editor._id });

  assert.equal((await api('POST', `/leads/${a._id}/documentation`, viewer, LINK)).status, 403);
  const docId = (await api('POST', `/leads/${a._id}/documentation`, editor, LINK)).body.data[0]._id;
  assert.equal((await api('DELETE', `/leads/${a._id}/documentation/${docId}`, viewer)).status, 403);

  // an entry id from another lead never matches
  assert.equal((await api('PUT', `/leads/${b._id}/documentation/${docId}`, editor, { title: 'x' })).status, 404);
  assert.equal((await api('DELETE', `/leads/${b._id}/documentation/${docId}`, editor)).status, 404);
  assert.equal((await api('POST', `/leads/${new mongoose.Types.ObjectId()}/documentation`, editor, LINK)).status, 404);
});

test('converting a lead to a client keeps its links', async () => {
  const boss = await mkUser('boss@x.com', { role: 'superadmin' });
  const lead = await mkLead({ company: 'Acme Co', email: 'lee@acme.com', stage: 'won' });
  await api('POST', `/leads/${lead._id}/documentation`, boss, LINK);

  const res = await api('POST', `/leads/${lead._id}/convert`, boss);
  assert.ok([200, 201].includes(res.status));
  const client = await Client.findOne({ companyName: 'Acme Co' });
  assert.equal(client.documentation.length, 1);
  assert.deepEqual([client.documentation[0].title, client.documentation[0].driveLink], ['Project brief', LINK.driveLink]);
});

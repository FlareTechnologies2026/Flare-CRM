// Month-end documentation: the 25th-5th window predicate, when proof is required, upload checks, cleanup after a failed
// submit, and who may download a document. In-memory MongoDB; nothing is emailed. Run with: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./leavesHttp');

const Leave = require('../models/Leave');
const LeavePolicy = require('../models/LeavePolicy');
const StoredFile = require('../models/StoredFile');
const leaves = require('../services/leaves');
const bank = require('../services/leaveBank');
const { addDays, weekdayOf, todayKey, monthKeyOf } = require('../utils/istDate');

let app;
let ann;
let eve;
let boss;
let manager;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);

before(async () => { app = await H.start(); H.mockMail(); });
after(async () => { await app.stop(); });
beforeEach(async () => {
  await H.reset();
  await StoredFile.deleteMany({});
  delete process.env.DOCUMENT_MAX_MB;
  ann = await H.mkUser('ann@x.com', { permissions: H.EMPLOYEE });
  eve = await H.mkUser('eve@x.com', { permissions: H.EMPLOYEE });
  manager = await H.mkUser('mgr@x.com', { permissions: H.REVIEWER });
  boss = await H.mkUser('boss@x.com', { role: 'superadmin' });
  await LeavePolicy.updateOne({ _id: 'leave' }, { $set: { bankStartMonth: monthKeyOf(todayKey()) } }, { upsert: true });
});

// a year in which the given month-day is (or is not) a Sunday
const yearWhere = (md, sunday) => { for (let y = 2090; y < 2130; y += 1) if ((weekdayOf(`${y}-${md}`) === 0) === sunday) return y; throw new Error('no year'); };
const longerWindow = (a, b) => bank.documentationFor({ leaveType: 'longer', startKey: a, endKey: b, reasonCategory: 'serious_health' });

// ---- the window predicate ---------------------------------------------------------------------------------------

test('window boundaries: the 24th is out, the 25th in, the 5th in, the 6th out', () => {
  const y = yearWhere('04-24', false);
  for (const [md, expected] of [['04-24', false], ['04-25', true], ['05-05', true], ['05-06', false]]) {
    const year = yearWhere(md, false);
    assert.equal(longerWindow(`${year}-${md}`, `${year}-${md}`).inWindow, expected, md);
  }
  assert.ok(y);
});

test('year end, leap February and non-leap February are all covered by the same rule', () => {
  const dec = longerWindow('2098-12-24', '2099-01-06');
  assert.ok(dec.windowDays.every((k) => k >= '2098-12-25' && k <= '2099-01-05'));
  assert.ok(dec.windowDays.includes('2098-12-25') === (weekdayOf('2098-12-25') !== 0));
  for (const [year, label] of [[2096, 'leap'], [2097, 'non-leap']]) {
    const w = longerWindow(`${year}-02-24`, `${year}-03-06`).windowDays;
    assert.ok(!w.includes(`${year}-02-24`) && !w.includes(`${year}-03-06`), label);
    for (let k = `${year}-02-25`; k <= `${year}-03-05`; k = addDays(k, 1)) {
      assert.equal(w.includes(k), weekdayOf(k) !== 0, `${label} ${k}`);
    }
  }
  assert.ok(longerWindow('2096-02-24', '2096-03-06').windowDays.some((k) => k === '2096-02-29') === (weekdayOf('2096-02-29') !== 0));
});

test('one qualifying chargeable day across two months is enough; a Sunday-only overlap is not', () => {
  const y = yearWhere('04-30', false);
  assert.equal(longerWindow(`${y}-04-20`, `${y}-04-26`).inWindow, true);
  assert.equal(longerWindow(`${y}-04-10`, `${y}-04-14`).inWindow, false);
  const sundayYear = yearWhere('04-25', true);
  assert.equal(longerWindow(`${sundayYear}-04-25`, `${sundayYear}-04-25`).inWindow, false);
});

test('proof is required only for a longer leave in the window for serious health or an emergency', () => {
  const k = (reasonCategory, leaveType = 'longer', range = ['2099-06-25', '2099-06-29']) => bank.documentationFor({ leaveType, startKey: range[0], endKey: range[1], reasonCategory }).required;
  assert.equal(k('serious_health'), true);
  assert.equal(k('emergency'), true);
  assert.equal(k('personal_planned'), false);
  assert.equal(k('other'), false);
  assert.equal(k('serious_health', 'longer', ['2099-06-10', '2099-06-12']), false);
  assert.equal(k('serious_health', 'monthly_paid'), false);
});

// ---- submitting with and without proof --------------------------------------------------------------------------

const IN = ['2099-06-25', '2099-06-27'];
const OUT = ['2099-06-10', '2099-06-12'];
const fields = (over = {}) => ({
  leaveType: 'longer', category: 'sick', reasonCategory: 'serious_health', startDate: IN[0], endDate: IN[1],
  reason: 'A serious medical condition that needs treatment and rest', ...over
});
const multipart = (data, files = []) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(data)) fd.append(k, v);
  for (const f of files) fd.append('documents', new Blob([f.buffer], { type: f.type }), f.name);
  return fd;
};
const pdf = (name = 'certificate.pdf', buffer = PDF) => ({ buffer, type: 'application/pdf', name });

test('serious health or an emergency inside the window is refused without a file', async () => {
  for (const reasonCategory of ['serious_health', 'emergency']) {
    const r = await app.api('POST', '/leaves', ann, fields({ reasonCategory }));
    assert.equal(r.status, 400, reasonCategory);
    assert.equal(r.body.code, 'DOCUMENT_REQUIRED');
  }
  assert.equal(await Leave.countDocuments({}), 0);
});

test('with a valid file it is accepted, the snapshot is stored, and no storage detail reaches the response', async () => {
  const r = await app.form('POST', '/leaves', ann, multipart(fields(), [pdf()]));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const doc = r.body.data.documents[0];
  assert.equal(doc.filename, 'certificate.pdf');
  assert.equal(doc.kind, 'medical');
  assert.equal(r.body.data.documentationRequired, true);
  assert.equal(r.body.data.monthEndWindow, true);
  assert.equal(r.body.data.chargedToBank, true);
  const text = JSON.stringify(r.body);
  assert.ok(!/sha256|"driver"|"key"|documents\/\d{4}/.test(text), 'no storage keys in the response');
  const list = await app.api('GET', '/leaves', ann);
  assert.ok(!/sha256|"driver"|documents\/\d{4}/.test(JSON.stringify(list.body)));
  const one = await app.api('GET', `/leaves/${r.body.data._id}`, manager);
  assert.ok(!/sha256|"driver"|documents\/\d{4}/.test(JSON.stringify(one.body)));
});

test('outside the window, or for a planned reason, no file is needed (files stay optional)', async () => {
  assert.equal((await app.api('POST', '/leaves', ann, fields({ startDate: OUT[0], endDate: OUT[1] }))).status, 201);
  assert.equal((await app.api('POST', '/leaves', eve, fields({ reasonCategory: 'personal_planned' }))).status, 201);
  const withPhoto = await app.form('POST', '/leaves', manager, multipart(fields({ reasonCategory: 'other', startDate: '2099-08-10', endDate: '2099-08-12' }), [{ buffer: PNG, type: 'image/png', name: 'photo.png' }]));
  assert.equal(withPhoto.status, 201);
  assert.equal(withPhoto.body.data.documents[0].contentType, 'image/png');
});

test('fake, oversize, wrong-type and too many files are rejected and nothing is kept', async () => {
  const fake = await app.form('POST', '/leaves', ann, multipart(fields(), [pdf('proof.pdf', Buffer.from('MZ this is not a pdf at all'))]));
  assert.equal(fake.status, 400);
  const text = await app.form('POST', '/leaves', ann, multipart(fields(), [{ buffer: Buffer.from('hello'), type: 'text/plain', name: 'proof.txt' }]));
  assert.equal(text.status, 400);
  const four = await app.form('POST', '/leaves', ann, multipart(fields(), [pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf'), pdf('d.pdf')]));
  assert.equal(four.status, 400);
  process.env.DOCUMENT_MAX_MB = '0.001';
  const big = await app.form('POST', '/leaves', ann, multipart(fields(), [pdf('big.pdf', Buffer.concat([PDF, Buffer.alloc(4000, 65)]))]));
  assert.equal(big.status, 413);
  delete process.env.DOCUMENT_MAX_MB;
  assert.equal(await Leave.countDocuments({}), 0);
  assert.equal(await StoredFile.countDocuments({}), 0);
  const regular = await app.form('POST', '/leaves', ann, multipart({ leaveType: 'monthly_paid', category: 'paid', startDate: OUT[0], endDate: OUT[0], reason: 'Family event' }, [pdf()]));
  assert.equal(regular.status, 400); // documents belong to longer leave only
});

test('if the leave cannot be created after the files were stored, the files are removed', async () => {
  assert.equal((await app.api('POST', '/leaves', ann, fields({ reasonCategory: 'personal_planned' }))).status, 201);
  const before = await StoredFile.countDocuments({});
  const clash = await app.form('POST', '/leaves', ann, multipart(fields(), [pdf()])); // same dates: overlap
  assert.equal(clash.status, 409);
  assert.equal(await StoredFile.countDocuments({}), before);
});

test('approval refuses a leave that needed proof and has none (defence in depth)', async () => {
  const l = await Leave.create({
    user: ann._id, leaveType: 'longer', category: 'sick', reasonCategory: 'emergency', startDate: new Date(`${IN[0]}T00:00:00Z`), endDate: new Date(`${IN[1]}T00:00:00Z`),
    days: 3, reason: 'An emergency that came up unexpectedly this week', status: 'Pending', chargedToBank: true, monthEndWindow: true, documentationRequired: true
  });
  await assert.rejects(leaves.decide({ id: l._id, actor: boss, status: 'Approved' }), (e) => { assert.equal(e.errorCode, 'DOCUMENT_REQUIRED'); return true; });
});

// ---- who can download -------------------------------------------------------------------------------------------

test('the owner, a manager and the superadmin can download; anyone else gets 404; no login gets 401', async () => {
  const made = await app.form('POST', '/leaves', ann, multipart(fields(), [pdf()]));
  const id = made.body.data._id;
  const docId = made.body.data.documents[0]._id;
  const url = `/leaves/${id}/documents/${docId}`;

  for (const who of [ann, manager, boss]) {
    const res = await app.raw('GET', url, who);
    assert.equal(res.status, 200);
    assert.deepEqual(res.buffer, PDF);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-disposition'), /^attachment/);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal((await app.raw('GET', url, eve)).status, 404);
  assert.equal((await app.raw('GET', url, null)).status, 401);
  assert.equal((await app.raw('GET', `/leaves/${id}/documents/000000000000000000000000`, ann)).status, 404);
  assert.equal((await app.raw('GET', `/leaves/${id}/documents/not-an-id`, ann)).status, 404);
});

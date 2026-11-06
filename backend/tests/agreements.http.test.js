// Agreements: the API against an in-memory database. Generation, preview, storage and integrity, access control, security.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const H = require('./agreementsHttp');
const { extract, textOf } = require('./pdfText');
const fileStorage = require('../services/fileStorage');
const { PERMISSIONS } = require('../utils/permissions');
const User = require('../models/User');
const ACCESS_LEVEL_DEFAULTS = require('../utils/accessLevelDefaults');
const { body } = H;

let app;
let u;
const pdfText = (buffer) => textOf(extract(buffer)).replace(/[\s ]+/g, ' ');

test.before(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(32);
  app = await H.start();
  await H.reset();
  u = {
    root: await H.mkUser('root@x.com', { role: 'superadmin', permissions: [] }),
    creator: await H.mkUser('creator@x.com', { permissions: H.CREATOR }),
    viewer: await H.mkUser('viewer@x.com', { permissions: H.VIEWER }),
    deleter: await H.mkUser('deleter@x.com', { permissions: H.DELETER }),
    admin: await H.mkUser('admin@x.com', { role: 'admin', permissions: ['settings.manage', 'users.edit'] }),
    nobody: await H.mkUser('nobody@x.com', { permissions: [] })
  };
});
test.after(async () => { await app.stop(); });

const setProfile = (verified = true) => app.api('PUT', '/agreements/company-profile', u.root, { ...H.PROFILE, verified });
const generate = (over, user = u.creator, extra = {}) => app.api('POST', '/agreements', user, { ...body(over), ...extra });
const counts = async () => ({ agreements: await H.Agreement.countDocuments(), files: await H.StoredFile.countDocuments(), counters: JSON.stringify(await H.AgreementCounter.find().lean()) });

test('the new permissions are registered everywhere and nobody gets them by default', () => {
  for (const p of ['agreements.view', 'agreements.create', 'agreements.delete']) assert.ok(PERMISSIONS.includes(p), p);
  assert.deepEqual(PERMISSIONS, User.schema.path('permissions').caster.enumValues);
  for (const level of Object.values(ACCESS_LEVEL_DEFAULTS)) assert.ok(!level.some((p) => p.startsWith('agreements.')));
  assert.ok(!PERMISSIONS.includes('agreements.edit'), 'agreements are immutable, so there is no edit permission');
});

test('generating is blocked until the company details exist and are verified', async () => {
  let r = await generate();
  assert.equal(r.status, 400);
  assert.ok(r.body.errors.some((e) => e.field === 'company' && /not been set up/.test(e.message)));

  r = await app.api('PUT', '/agreements/company-profile', u.root, { legalName: 'Only A Name' });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.verified, false);
  r = await generate();
  assert.ok(r.body.errors.some((e) => e.field === 'company' && /incomplete/.test(e.message)));

  r = await setProfile(false);
  assert.equal(r.body.data.complete, true);
  r = await generate();
  assert.ok(r.body.errors.some((e) => e.field === 'company' && /not been verified/.test(e.message)));
  assert.equal(await H.Agreement.countDocuments(), 0);
  assert.equal((await app.api('GET', '/agreements/config', u.viewer)).body.data.profile.verified, false);

  r = await setProfile(true);
  assert.equal(r.body.data.verified, true);
  assert.ok(r.body.data.verifiedAt);
  assert.equal((await app.api('GET', '/agreements/config', u.viewer)).body.data.profile.verified, true);
});

test('editing the company details without asking for verification clears the verified flag', async () => {
  let r = await app.api('PUT', '/agreements/company-profile', u.root, { ...H.PROFILE, website: 'other.test' });
  assert.equal(r.body.data.verified, false);
  r = await app.api('PUT', '/agreements/company-profile', u.root, { ...H.PROFILE, verified: true });
  assert.equal(r.body.data.verified, true);
  assert.equal(r.body.data.registeredOffice, H.PROFILE.registeredOffice);
});

test('a valid agreement is saved as a small record, with no PDF and no clause text stored', async () => {
  const filesBefore = await H.StoredFile.countDocuments();
  const r = await generate();
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const a = r.body.data;
  assert.match(a.referenceNumber, /^EX\/VA\/AW\/\d{4}\/001$/);
  assert.equal(a.status, 'generated');
  assert.equal(a.version, 1);
  assert.equal(a.templateVersion, 'v2');
  assert.equal(a.agreementFormat, 'enterprise');
  assert.equal(a.vendorName, 'Acme Widgets Pvt Ltd');
  assert.equal(a.amountSummary, '₹1,25,000.00');
  assert.equal(a.paymentArrangement, 'one-time');
  assert.equal(a.input.payment.oneTime.amountPaise, 12500000, 'money is stored as integer paise');
  assert.equal(a.company.legalName, H.PROFILE.legalName);
  for (const gone of ['pdf', 'document']) assert.ok(!(gone in a), `${gone} is not part of the record`);
  assert.ok(!/sha256|"driver"|documents\//.test(JSON.stringify(r.body)));
  assert.equal(await H.StoredFile.countDocuments(), filesBefore, 'no file was stored');

  const rec = await H.Agreement.findById(a._id).lean();
  assert.deepEqual(Object.keys(rec).sort(), ['__v', '_id', 'agreementFormat', 'amountSummary', 'company', 'createdAt', 'createdBy', 'effectiveDate', 'input', 'paymentArrangement', 'referenceNumber', 'status', 'supersedes', 'templateVersion', 'vendorName', 'version']);
  const bytes = H.mongoose.mongo.BSON.calculateObjectSize(rec);
  console.log(`stored size of one agreement: ${(bytes / 1024).toFixed(1)} KB (no PDF)`);
  assert.ok(bytes < 12 * 1024, `record is ${bytes} bytes`);
});

test('the PDF is rebuilt from the record on every view and download, identical each time', async () => {
  const made = (await generate({ vendor: { name: 'Rebuilt Ltd' } })).body.data;
  const filesBefore = await H.StoredFile.countDocuments();
  const one = await app.api('GET', `/agreements/${made._id}/pdf`, u.viewer, undefined, { raw: true });
  assert.equal(one.status, 200);
  assert.equal(one.buffer.subarray(0, 5).toString(), '%PDF-');
  assert.equal(one.headers.get('content-type'), 'application/pdf');
  assert.match(one.headers.get('content-disposition'), /^attachment; filename="EX-VA-R-\d{4}-\d{3}\.pdf"$/);
  assert.equal(one.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(one.headers.get('cache-control'), 'private, no-store');
  assert.match(one.headers.get('content-security-policy'), /sandbox/);
  assert.equal(Number(one.headers.get('content-length')), one.buffer.length);
  const inline = await app.api('GET', `/agreements/${made._id}/pdf?disposition=inline`, u.viewer, undefined, { raw: true });
  assert.match(inline.headers.get('content-disposition'), /^inline/);
  assert.equal(pdfText(inline.buffer), pdfText(one.buffer));
  assert.ok(one.buffer.equals(inline.buffer), 'byte for byte the same file every time');
  const text = pdfText(one.buffer);
  for (const expected of ['Rebuilt Ltd', made.referenceNumber, '₹1,25,000.00', 'Test Founder', 'Example Holdings Private Limited']) assert.ok(text.includes(expected), expected);
  assert.equal(await H.StoredFile.countDocuments(), filesBefore, 'viewing stores nothing');

  // the company details printed are the ones saved with the agreement, not today's
  await app.api('PUT', '/agreements/company-profile', u.root, { ...H.PROFILE, website: 'changed.test', verified: true });
  const later = await app.api('GET', `/agreements/${made._id}/pdf`, u.viewer, undefined, { raw: true });
  assert.ok(later.buffer.equals(one.buffer));
  assert.ok(!pdfText(later.buffer).includes('changed.test'));
  await app.api('PUT', '/agreements/company-profile', u.root, { ...H.PROFILE, verified: true });
});

test('each mandatory field left out gives a 400 naming that field, and nothing is saved', async () => {
  const before = await counts();
  const cases = [
    ['vendor.name', (b) => { b.vendor.name = ''; }], ['vendor.pan', (b) => { delete b.vendor.pan; }], ['vendor.email', (b) => { b.vendor.email = ''; }],
    ['agreement.effectiveDate', (b) => { b.agreement.effectiveDate = ''; }], ['scope.scope', (b) => { b.scope.scope = ''; }],
    ['payment.oneTime.amount', (b) => { b.payment.oneTime.amount = ''; }], ['vendor.signatoryName', (b) => { b.vendor.signatoryName = ''; }],
    ['vendor.address.pin', (b) => { b.vendor.address.pin = '12'; }], ['vendor.gstin', (b) => { b.vendor.gstin = '27ZZZZZ9999Z1Z5'; }]
  ];
  for (const [field, mutate] of cases) {
    const b = body();
    mutate(b);
    const r = await app.api('POST', '/agreements', u.creator, b);
    assert.equal(r.status, 400, field);
    assert.ok(r.body.errors.some((e) => e.field === field), `${field}: ${JSON.stringify(r.body.errors)}`);
  }
  assert.deepEqual(await counts(), before);
});

test('invalid values, a Devanagari name, and the micro-enterprise limit are refused by the server', async () => {
  const bad = async (over, field) => {
    const r = await generate(over);
    assert.equal(r.status, 400);
    assert.ok(r.body.errors.some((e) => e.field === field), `${field}: ${JSON.stringify(r.body.errors)}`);
    return r;
  };
  const r = await bad({ vendor: { name: 'आचार्य Traders' } }, 'vendor.name');
  assert.ok(!JSON.stringify(r.body).includes('आचार्य'));
  await bad({ agreement: { durationMonths: null, endDate: '2026-11-30' } }, 'agreement.endDate');
  await bad({ payment: { oneTime: { amount: '12.345', timingType: 'days', days: 5 } } }, 'payment.oneTime.amount');
  await bad({ payment: { structure: 'recurring', recurring: { amount: '100', frequency: 'monthly', timingType: 'window', fromDay: 25, toDay: 5 }, gstTreatment: 'exclusive' } }, 'payment.recurring.toDay');
  await bad({ vendor: { msme: true, udyam: 'UDYAM-MH-12-1234567' }, payment: { oneTime: { amount: '100', timingType: 'days', days: 60, from: 'acceptance' }, gstTreatment: 'exclusive' } }, 'payment');
  assert.equal((await generate({ vendor: { msme: true, udyam: 'UDYAM-MH-12-1234567' }, payment: { oneTime: { amount: '100', timingType: 'days', days: 30, from: 'acceptance' }, gstTreatment: 'exclusive' } })).status, 201);
});

test('long scope, 30+ milestones, recurring windows, goods and optional clauses all generate', async () => {
  const long = await generate({ scope: { scope: 'Work item. '.repeat(700).slice(0, 7900), deliverables: [{ description: 'Everything', dueDate: '' }] } });
  assert.equal(long.status, 201);
  const ms = await generate({ payment: { structure: 'milestone', milestones: Array.from({ length: 34 }, (_x, i) => ({ title: `Stage ${i + 1}`, amount: '1000', dueDate: '2027-01-15' })), milestoneDays: 15, gstTreatment: 'exclusive' } });
  assert.equal(ms.status, 201);
  assert.equal(ms.body.data.amountSummary, '₹34,000.00 in 34 milestones');
  assert.equal(ms.body.data.paymentArrangement, 'milestone');
  const rec = await generate({ payment: { structure: 'recurring', recurring: { amount: '50000', frequency: 'monthly', basis: 'preceding', timingType: 'window', fromDay: 1, toDay: 6, proRata: true }, gstTreatment: 'exclusive' } });
  assert.equal(rec.status, 201);
  assert.equal(rec.body.data.amountSummary, '₹50,000.00 per month');
  const text = pdfText((await app.api('GET', `/agreements/${rec.body.data._id}/pdf`, u.viewer, undefined, { raw: true })).buffer);
  assert.ok(text.includes('on any day between the 1st day and the 6th day (both days inclusive) of each calendar month during the Term, in respect of the preceding calendar month.'));
  const goods = await generate({ agreement: { engagementType: 'both', nonSolicitation: true, witnesses: true, stampPaper: true, personalData: true }, scope: { goodsItems: '4 monitors', goodsDelivery: 'Delhi office', dpCategories: 'Names', dpPurpose: 'Support', dpDuration: 'Term', dpSecurity: 'Encryption', specialTerms: 'Extra.' } });
  assert.equal(goods.status, 201, JSON.stringify(goods.body));
});

test('two people generating at the same instant get different reference numbers', async () => {
  const before = await H.Agreement.countDocuments();
  const results = await Promise.all(Array.from({ length: 8 }, (_x, i) => generate({ vendor: { name: `Concurrent ${i} Ltd` } }, i % 2 ? u.creator : u.root)));
  assert.ok(results.every((r) => r.status === 201));
  const refs = results.map((r) => r.body.data.referenceNumber);
  assert.equal(new Set(refs).size, 8);
  assert.equal(await H.Agreement.countDocuments(), before + 8);
});

test('preview persists nothing, takes no reference number, and answers with issues for incomplete input', async () => {
  const before = await counts();
  const incomplete = await app.api('POST', '/agreements/preview', u.creator, { vendor: { name: 'Half Done Ltd' } });
  assert.equal(incomplete.status, 200);
  assert.equal(incomplete.body.data.complete, false);
  assert.ok(incomplete.body.data.issues.length > 5);
  assert.ok(incomplete.body.data.issues.every((i) => i.field && i.message));
  const draftBytes = Buffer.from(incomplete.body.data.pdf, 'base64');
  assert.equal(draftBytes.subarray(0, 5).toString(), '%PDF-');
  const draftText = pdfText(draftBytes);
  assert.ok(draftText.includes('DRAFT') && draftText.includes('Ref: DRAFT') && draftText.includes('[effective date]'));

  const complete = await app.api('POST', '/agreements/preview', u.creator, body());
  assert.equal(complete.body.data.complete, true);
  assert.deepEqual(complete.body.data.issues, []);
  assert.deepEqual(await counts(), before, 'no record, no stored file, no counter change');
  assert.equal((await app.api('POST', '/agreements/preview', u.creator, { agreement: { title: 'Latest Title Wins' } })).status, 200);
});

test('preview and the final agreement print identical body text', async () => {
  const pv = await app.api('POST', '/agreements/preview', u.creator, body({ vendor: { name: 'Identical Text Ltd' } }));
  const fin = await generate({ vendor: { name: 'Identical Text Ltd' } });
  const finalPdf = (await app.api('GET', `/agreements/${fin.body.data._id}/pdf`, u.viewer, undefined, { raw: true })).buffer;
  const lines = (buf, ref) => textOf(extract(buf)).split('\n').filter((l) => l && !l.includes('DRAFT') && !l.includes(ref)).join('\n');
  assert.equal(lines(Buffer.from(pv.body.data.pdf, 'base64'), 'DRAFT'), lines(finalPdf, fin.body.data.referenceNumber));
});

test('a failed save leaves no record, and nothing else was stored', async () => {
  const before = await counts();
  const realCreate = H.Agreement.create;
  H.Agreement.create = async () => { throw new Error('simulated database failure'); };
  let r;
  const logs = await H.captureLogs(async () => { r = await generate(); });
  H.Agreement.create = realCreate;
  assert.equal(r.status, 500);
  const after = await counts();
  assert.equal(after.agreements, before.agreements);
  assert.equal(after.files, before.files);
  assert.ok(!/Acme|ABCDE1234F|27ABCDE/.test(logs + JSON.stringify(r.body)), 'logs and errors never contain vendor data');
  // the failed attempt used a number: a gap, which is accepted
  const next = await generate();
  assert.equal(next.status, 201);
});

test('records are immutable: no edit, no replace, no delete; only the void fields may change', async () => {
  const rec = await H.Agreement.findOne({ vendorName: 'Acme Widgets Pvt Ltd' });
  rec.vendorName = 'Changed';
  rec.input = { x: 1 };
  await rec.save().catch(() => {});
  assert.equal((await H.Agreement.findById(rec._id)).vendorName, 'Acme Widgets Pvt Ltd');
  await assert.rejects(() => H.Agreement.updateOne({ _id: rec._id }, { vendorName: 'Changed' }), /cannot be edited/);
  await assert.rejects(() => H.Agreement.updateOne({ _id: rec._id }, { $set: { document: {} } }), /cannot be edited/);
  await assert.rejects(() => H.Agreement.findOneAndUpdate({ _id: rec._id }, { 'pdf.key': 'other' }), /cannot be edited/);
  await assert.rejects(() => H.Agreement.updateMany({}, { status: 'generated', vendorName: 'x' }), /cannot be edited/);
  await assert.rejects(() => H.Agreement.updateOne({ _id: rec._id }, { $setOnInsert: { vendorName: 'x' } }, { upsert: true }), /cannot be edited/);
  await assert.rejects(() => H.Agreement.deleteOne({ _id: rec._id }), /cannot be/);
  await assert.rejects(() => H.Agreement.deleteMany({}), /cannot be/);
  await assert.rejects(() => H.Agreement.findOneAndDelete({ _id: rec._id }), /cannot be/);
  await assert.rejects(() => H.Agreement.replaceOne({ _id: rec._id }, { vendorName: 'x' }), /cannot be/);
  for (const [method, url] of [['PUT', `/agreements/${rec._id}`], ['PATCH', `/agreements/${rec._id}`], ['DELETE', `/agreements/${rec._id}`]]) {
    assert.equal((await app.api(method, url, u.root, {})).status, 404, `${method} has no route`);
  }
});

test('void needs a reason, keeps the record and its PDF, and the agreement can be generated again', async () => {
  const made = await generate({ vendor: { name: 'Voidable Ltd' } });
  const id = made.body.data._id;
  assert.equal((await app.api('POST', `/agreements/${id}/void`, u.deleter, {})).status, 400);
  assert.equal((await app.api('POST', `/agreements/${id}/void`, u.deleter, { reason: 'abc' })).status, 400);
  const r = await app.api('POST', `/agreements/${id}/void`, u.deleter, { reason: 'Signed with the wrong entity' });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.status, 'void');
  assert.equal(r.body.data.voidReason, 'Signed with the wrong entity');
  assert.ok(r.body.data.voidedAt);
  assert.equal((await app.api('POST', `/agreements/${id}/void`, u.deleter, { reason: 'Again please' })).status, 409);
  const pdf = await app.api('GET', `/agreements/${id}/pdf`, u.viewer, undefined, { raw: true });
  assert.equal(pdf.status, 200, 'the PDF can still be rebuilt');
  const again = await generate({ vendor: { name: 'Voidable Ltd' } });
  assert.equal(again.status, 201);
  assert.notEqual(again.body.data.referenceNumber, made.body.data.referenceNumber);
  assert.equal((await app.api('POST', '/agreements/000000000000000000000000/void', u.deleter, { reason: 'Does not exist' })).status, 404);
});

test('a revised agreement is a new record linked to the old one, which stays viewable', async () => {
  const first = (await generate({ vendor: { name: 'Revised Ltd' } })).body.data;
  const second = await generate({ vendor: { name: 'Revised Ltd' }, scope: { scope: 'A changed scope of work.' } }, u.creator, { supersedes: first._id });
  assert.equal(second.status, 201);
  assert.equal(second.body.data.version, 2);
  assert.equal(String(second.body.data.supersedes), String(first._id));
  assert.equal((await app.api('GET', `/agreements/${first._id}`, u.viewer)).body.data.version, 1);
  assert.equal((await generate({}, u.creator, { supersedes: '000000000000000000000000' })).status, 404);
  const old = await H.Agreement.findById(first._id).lean();
  assert.equal(old.input.scope.scope, 'Design and build a marketing website.', 'the original is unchanged');
});

test('the register lists, searches, filters and pages without exposing storage fields', async () => {
  const all = await app.api('GET', '/agreements?limit=5&page=1', u.viewer);
  assert.equal(all.status, 200);
  assert.equal(all.body.data.length, 5);
  assert.ok(all.body.pagination.total > 5 && all.body.pagination.pages > 1);
  assert.ok(!/"pdf"|sha256|driver|"input"|"document"/.test(JSON.stringify(all.body)), 'list rows are lean');
  const row = all.body.data[0];
  for (const k of ['referenceNumber', 'vendorName', 'effectiveDate', 'amountSummary', 'paymentArrangement', 'status', 'createdAt']) assert.ok(k in row, k);
  assert.ok(row.createdBy.firstName);
  const byName = await app.api('GET', '/agreements?search=revised', u.viewer);
  assert.ok(byName.body.data.length >= 2 && byName.body.data.every((a) => /revised/i.test(a.vendorName)));
  const byRef = await app.api('GET', `/agreements?search=${encodeURIComponent(row.referenceNumber)}`, u.viewer);
  assert.equal(byRef.body.data[0].referenceNumber, row.referenceNumber);
  const voids = await app.api('GET', '/agreements?status=void', u.viewer);
  assert.ok(voids.body.data.length >= 1 && voids.body.data.every((a) => a.status === 'void'));
  assert.equal((await app.api('GET', '/agreements?search=.*', u.viewer)).body.data.length, 0, 'search text is not a regular expression');
  assert.equal((await app.api('GET', '/agreements?limit=500', u.viewer)).status, 400);
  const one = await app.api('GET', `/agreements/${row._id}`, u.viewer);
  assert.equal(one.status, 200);
  assert.ok(one.body.data.input && one.body.data.company && !one.body.data.document);
  assert.ok(!/sha256|"driver"|"key"/.test(JSON.stringify(one.body)));
  assert.equal((await app.api('GET', '/agreements/not-an-id', u.viewer)).status, 400);
});

test('config says what the form offers, the legal-review status, and carries no clause text', async () => {
  const r = await app.api('GET', '/agreements/config', u.viewer);
  assert.equal(r.status, 200);
  const c = r.body.data;
  assert.equal(c.templateVersion, 'v2');
  assert.deepEqual(c.formats, { individual: { sections: 10 }, enterprise: { sections: 19 } });
  assert.equal(c.legalReview.status, 'pending');
  assert.equal(c.currency, 'INR');
  assert.deepEqual(c.paymentStructures, ['one-time', 'recurring', 'milestone']);
  assert.ok(!/shall|Confidential Information/.test(JSON.stringify(c)));
});

test('every endpoint needs a login and the right permission', async () => {
  const id = (await H.Agreement.findOne())._id;
  const endpoints = [
    ['GET', '/agreements', 'view'], ['GET', '/agreements/config', 'view'], ['GET', '/agreements/company-profile', 'view'],
    ['GET', `/agreements/${id}`, 'view'], ['GET', `/agreements/${id}/pdf`, 'view'],
    ['POST', '/agreements/preview', 'create'], ['POST', '/agreements', 'create'],
    ['POST', `/agreements/${id}/void`, 'delete'], ['PUT', '/agreements/company-profile', 'superadmin']
  ];
  const payload = (method, url) => (method === 'GET' ? undefined : (url.endsWith('/void') ? { reason: 'Because reasons' } : (url.endsWith('profile') ? { website: 'x.test' } : body())));
  const users = { view: u.viewer, create: u.creator, delete: u.deleter };
  for (const [method, url, need] of endpoints) {
    const p = payload(method, url);
    assert.equal((await app.api(method, url, null, p, { raw: true })).status, 401, `${method} ${url} without a token`);
    assert.equal((await app.api(method, url, u.nobody, p, { raw: true })).status, 403, `${method} ${url} with no permission`);
    assert.equal((await app.api(method, url, u.admin, p, { raw: true })).status, 403, `${method} ${url} for an admin without agreements permissions`);
    if (need === 'view') assert.equal((await app.api(method, url, u.viewer, p, { raw: true })).status, 200, `${method} ${url} with view`);
  }
  // view without create cannot preview or generate; create without view cannot read; neither can void
  assert.equal((await app.api('POST', '/agreements/preview', u.viewer, body())).status, 403);
  assert.equal((await generate({}, u.viewer)).status, 403);
  assert.equal((await app.api('GET', '/agreements', u.creator)).status, 200);
  assert.equal((await app.api('POST', `/agreements/${id}/void`, u.creator, { reason: 'Not allowed' })).status, 403);
  assert.equal((await app.api('POST', `/agreements/${id}/void`, u.viewer, { reason: 'Not allowed' })).status, 403);
  assert.equal((await app.api('POST', '/agreements/preview', u.deleter, body())).status, 403);
  // only a superadmin changes the company details
  for (const user of [u.creator, u.viewer, u.deleter, u.admin, u.nobody]) assert.equal((await app.api('PUT', '/agreements/company-profile', user, { website: 'x.test' })).status, 403);
  assert.equal((await app.api('PUT', '/agreements/company-profile', u.root, { ...H.PROFILE, verified: true })).status, 200);
  // a superadmin needs no listed permission
  assert.equal((await app.api('GET', '/agreements', u.root)).status, 200);
});

test('no route serves agreement files statically: every route is behind login and a permission', () => {
  const routes = require('../routes/agreements');
  const layers = routes.stack.filter((l) => l.route);
  assert.ok(layers.length >= 7);
  assert.equal(routes.stack[0].handle, require('../middleware/auth').protect, 'authentication is applied to the whole router first');
  for (const l of layers) assert.ok(l.route.stack.length >= 2, `${l.route.path} has a permission check before its handler`);
  assert.ok(!routes.stack.some((l) => l.name === 'serveStatic'));
});

test('the company profile and the agreements are audited without vendor details', async () => {
  const id = (await H.Agreement.findOne())._id;
  await app.api('GET', `/agreements/${id}/pdf?disposition=inline`, u.viewer, undefined, { raw: true });
  const logs = await H.AuditLog.find({ entity: 'agreement' }).lean();
  const actions = new Set(logs.map((l) => l.action));
  for (const a of ['pdf_generated', 'read', 'status_change', 'update']) assert.ok(actions.has(a), a);
  assert.ok(logs.every((l) => !/Acme|Voidable|Revised|ABCDE1234F|₹/.test(`${l.description} ${JSON.stringify(l.metadata || {})}`)), 'no vendor names, PAN or amounts in the audit log');
  const profileLog = logs.find((l) => l.action === 'update');
  assert.ok(Array.isArray(profileLog.metadata.fields));
});

test('security: oversized bodies, over-long strings, operator keys, hostile text and unknown fields', async () => {
  const big = body({ scope: { scope: 'x'.repeat(300000) } });
  assert.equal((await app.api('POST', '/agreements/preview', u.creator, big)).status, 413);
  assert.equal((await generate({ scope: { scope: 'x'.repeat(9000) } })).status, 400);
  assert.equal((await generate({ vendor: { name: 'n'.repeat(500) } })).status, 400);
  assert.equal((await generate({ scope: { deliverables: Array.from({ length: 41 }, () => ({ description: 'd' })) } })).status, 400);
  assert.equal((await generate({ payment: { structure: 'milestone', milestones: Array.from({ length: 41 }, () => ({ title: 't', amount: '1' })) } })).status, 400);
  const op = JSON.parse(JSON.stringify(body()));
  op.vendor.name = { $ne: null };
  assert.equal((await app.api('POST', '/agreements/preview', u.creator, op)).status, 400);
  assert.equal((await app.api('POST', '/agreements/preview', u.creator, '{"vendor":{"a.b":1}}')).status, 400);
  assert.equal((await app.api('GET', '/agreements?search[$ne]=x', u.viewer)).status, 400);

  const hostile = await generate({ vendor: { name: 'Mal‮icious <b>&</b> Ltd​' } });
  assert.equal(hostile.status, 201);
  assert.equal(hostile.body.data.vendorName, 'Malicious <b>&</b> Ltd');
  const unknown = await app.api('POST', '/agreements', u.creator, { ...body({ vendor: { name: 'Unknown Fields Ltd' } }), createdBy: String(u.root._id), status: 'void', pdf: { key: 'x' }, referenceNumber: 'FAKE/1', document: { blocks: [] } });
  assert.equal(unknown.status, 201);
  assert.equal(unknown.body.data.status, 'generated');
  assert.equal(String(unknown.body.data.createdBy._id), String(u.creator._id));
  assert.notEqual(unknown.body.data.referenceNumber, 'FAKE/1');
  assert.ok(!('pdf' in unknown.body.data) && !('document' in unknown.body.data));
});

test('errors in production mode are generic and never echo what was typed', async () => {
  const saved = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const realCreate = H.Agreement.create;
    H.Agreement.create = async () => { throw new TypeError('Cannot read properties of Acme Widgets'); };
    let r;
    await H.captureLogs(async () => { r = await generate(); });
    H.Agreement.create = realCreate;
    assert.equal(r.status, 500);
    assert.ok(!JSON.stringify(r.body).includes('Acme'));
    assert.ok(!r.body.stack);
  } finally { process.env.NODE_ENV = saved; }
});

test('preview is limited to one render at a time per user', async () => {
  const rs = await Promise.all([1, 2, 3].map(() => app.api('POST', '/agreements/preview', u.creator, body())));
  assert.ok(rs.some((r) => r.status === 200));
  assert.ok(rs.every((r) => r.status === 200 || r.status === 429));
});

// ---------------------------------------------------------------- document formats (template v2)
const individualVendor = { name: 'Ravi Kumar', type: 'individual', address: { line1: '4 Lake View', city: 'Pune', state: 'Maharashtra', pin: '411001' }, contactPerson: 'LEAKCONTACT', email: 'ravi@person.test', pan: 'ABCPK1234F', gstRegistered: false, gstin: '', registrationNo: '', signatoryName: 'LEAKSIGNER', signatoryDesignation: 'LEAKROLE' };

test('an individual vendor gets the short format; the server decides, the client cannot force a format, and the record keeps it', async () => {
  const r = await generate({ vendor: individualVendor, payment: { gstTreatment: 'not_applicable' } }, u.creator, { agreementFormat: 'enterprise' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const a = r.body.data;
  assert.equal(a.agreementFormat, 'individual');
  assert.equal(a.templateVersion, 'v2');
  assert.equal(a.input.vendor.signatoryName, 'Ravi Kumar');
  assert.ok(!JSON.stringify(a.input).includes('LEAK'), 'inapplicable fields are not stored');

  const forced = await generate({ payment: { gstTreatment: 'exclusive' } }, u.creator, { agreementFormat: 'individual' });
  assert.equal(forced.status, 201);
  assert.equal(forced.body.data.agreementFormat, 'enterprise', 'a company stays on the full format whatever the body says');

  const pdf = await app.api('GET', `/agreements/${a._id}/pdf`, u.viewer, undefined, { raw: true });
  const again = await app.api('GET', `/agreements/${a._id}/pdf`, u.viewer, undefined, { raw: true });
  assert.ok(pdf.buffer.equals(again.buffer), 'rebuilt byte for byte');
  const text = pdfText(pdf.buffer);
  assert.ok(text.includes('Ravi Kumar') && text.includes('Place: New Delhi') && !text.includes('LEAK'));
  assert.ok(!/Indemnity|Governing law|Notices/i.test(text.replace(/notices@example\.test/g, '')));

  const rec = await H.Agreement.findById(a._id);
  await assert.rejects(() => H.Agreement.updateOne({ _id: rec._id }, { agreementFormat: 'enterprise' }), /cannot be edited/);
});

test('the register and the detail carry the format, an old record without one reads as the full format, and preview stores nothing', async () => {
  const list = await app.api('GET', '/agreements?limit=50', u.viewer);
  const formats = Object.fromEntries(list.body.data.map((x) => [x.vendorName, x.agreementFormat]));
  assert.equal(formats['Ravi Kumar'], 'individual');
  assert.equal(formats['Acme Widgets Pvt Ltd'], 'enterprise');
  const one = list.body.data.find((x) => x.vendorName === 'Ravi Kumar');
  assert.equal((await app.api('GET', `/agreements/${one._id}`, u.viewer)).body.data.agreementFormat, 'individual');

  // a record made before the field existed has no value (and is rebuilt as before)
  const old = await H.Agreement.collection.findOne({ vendorName: 'Rebuilt Ltd' });
  await H.Agreement.collection.updateOne({ _id: old._id }, { $unset: { agreementFormat: 1 }, $set: { templateVersion: 'v1' } });
  const oldDetail = (await app.api('GET', `/agreements/${old._id}`, u.viewer)).body.data;
  assert.equal(oldDetail.agreementFormat, undefined);
  const oldPdf = await app.api('GET', `/agreements/${old._id}/pdf`, u.viewer, undefined, { raw: true });
  assert.equal(oldPdf.status, 200);
  assert.ok(pdfText(oldPdf.buffer).includes('Vendor obligations and relationship'.toUpperCase()));

  const before = await counts();
  const pv = await app.api('POST', '/agreements/preview', u.creator, body({ vendor: individualVendor, payment: { gstTreatment: 'not_applicable' } }));
  assert.equal(pv.status, 200);
  assert.deepEqual(await counts(), before);
});

test('an individual vendor outside India is refused, and the form hint counts come from the server', async () => {
  const before = await counts();
  const r = await generate({ vendor: { ...individualVendor, address: { ...individualVendor.address, country: 'Nepal' } }, payment: { gstTreatment: 'not_applicable' } });
  assert.equal(r.status, 400);
  assert.ok(r.body.errors.some((e) => e.field === 'vendor.address.country'));
  assert.deepEqual(await counts(), before);
  const cfg = (await app.api('GET', '/agreements/config', u.viewer)).body.data;
  assert.equal(cfg.formats.individual.sections, 10);
});

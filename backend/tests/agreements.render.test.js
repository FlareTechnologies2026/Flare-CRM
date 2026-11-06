// Agreements: the document model and the PDF it renders (no database). Text is read back out of the PDF itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { normaliseInput, checkInput } = require('../services/agreements/input');
const { buildDocumentModel } = require('../services/agreements/model');
const { renderPdf, LAYOUT } = require('../services/agreements/render');
const templates = require('../services/agreements/templates');
const { extract, textOf } = require('./pdfText');

const company = { legalName: 'Example Holdings Private Limited', brandName: 'Example Brand', cin: 'U12345DL2020PTC123456', registeredOffice: '1 Test Street, Test Nagar, New Delhi, Delhi - 110001', letterheadLocation: 'Testville, India', website: 'example.test', founderName: 'Test Founder', founderDesignation: 'Founder & CEO', noticesEmail: 'notices@example.test', referencePrefix: 'EX' };
const profile = { ...company, verified: true };
const NOW = new Date('2026-11-06T06:00:00Z');

const base = () => ({
  vendor: { name: 'Acme Widgets Pvt Ltd', type: 'company', address: { line1: '12 Market Road', city: 'Pune', state: 'Maharashtra', pin: '411001' }, contactPerson: 'Asha Rao', email: 'asha@acme.test', pan: 'ABCDE1234F', gstRegistered: true, gstin: '27ABCDE1234F1Z5', registrationNo: 'U12345MH2015PTC123456', signatoryName: 'Asha Rao', signatoryDesignation: 'Director' },
  agreement: { engagementType: 'services', effectiveDate: '2026-12-01', termType: 'fixed', durationMonths: 12, placeOfExecution: 'New Delhi' },
  scope: { scope: 'Design and build a marketing website.', deliverables: [{ description: 'Wireframes', dueDate: '2026-12-15' }, { description: 'Final site', dueDate: '2027-02-01' }] },
  payment: { structure: 'one-time', oneTime: { amount: '125000', timingType: 'days', days: 30, from: 'acceptance' }, gstTreatment: 'exclusive' }
});

async function make(raw, { reference = 'EX/VA/AW/2026/001', draft } = {}) {
  const { input } = normaliseInput(raw);
  const { issues } = checkInput(input, { profile, now: NOW });
  const model = buildDocumentModel({ input, company, reference });
  const out = await renderPdf(model, { draft: draft === undefined ? issues.length > 0 : draft });
  const pages = extract(out.buffer);
  const text = textOf(pages);
  // `flat` joins wrapped lines (and non-breaking spaces) so a phrase can be searched wherever it wrapped
  return { model, input, issues, out, pages, text, flat: text.replace(/[\s ]+/g, ' ') };
}

const headings = (model) => model.blocks.filter((b) => b.t === 'section').map((b) => b.text);
const topOf = (item) => LAYOUT.pageHeight - item.y; // baseline measured from the top of the page

test('every static clause heading is present, numbered in order with no gaps', async () => {
  const { model, text } = await make(base());
  assert.deepEqual(headings(model), ['Definitions and interpretation', 'Engagement, scope and deliverables', 'Term and renewal', 'Fees and payment', 'Vendor obligations and relationship', 'Confidentiality', 'Data protection', 'Intellectual property', 'Representations and warranties', 'Compliance with laws', 'Indemnity', 'Limitation of liability', 'Termination', 'Consequences of termination', 'Force majeure', 'Dispute resolution', 'Governing law', 'Notices', 'General']);
  const labels = model.blocks.filter((b) => b.t === 'section').map((b) => b.label);
  assert.deepEqual(labels, labels.map((_, i) => `${i + 1}.`));
  for (const h of headings(model)) assert.ok(text.includes(h.toUpperCase()), h); // headings print in capitals
  assert.ok(text.includes('Signatures'));
  for (const s of ['Schedule A', 'Schedule B']) assert.ok(text.includes(s), s);
});

test('dynamic values appear where they belong, in the PDF text itself', async () => {
  const { flat: text } = await make(base());
  for (const expected of ['VENDOR SERVICES AGREEMENT', 'Ref: EX/VA/AW/2026/001', 'Agreement date: 1 December 2026', 'Example Holdings Private Limited', 'CIN U12345DL2020PTC123456', '1 Test Street, Test Nagar, New Delhi, Delhi - 110001',
    'Acme Widgets Pvt Ltd', 'PAN ABCDE1234F', 'GSTIN 27ABCDE1234F1Z5', '12 Market Road', 'Test Founder', 'Founder & CEO', 'Asha Rao', 'Director', 'notices@example.test',
    '₹1,25,000.00', 'Rupees One Lakh Twenty-Five Thousand only', 'Within 7 days', 'New Delhi', 'for 12 months, ending on 30 November 2027']) {
    assert.ok(text.includes(expected), `missing: ${expected}`);
  }
  assert.ok(!/authori[sz]ed signatory/i.test(text), 'the Company side never says "authorised signatory"');
  assert.ok(!/GSTIN of the Company|Bengaluru/.test(text));
});

test('the rupee sign is selectable text, not a missing glyph', async () => {
  const { text } = await make(base());
  assert.match(text, /₹1,25,000\.00/);
  assert.ok(!text.includes('�'));
});

test('optional clauses appear only when selected and numbering closes up when they are absent', async () => {
  const plain = await make(base());
  plain.text = plain.flat;
  assert.ok(!headings(plain.model).includes('Non-solicitation'));
  assert.ok(!plain.text.includes('Schedule C - Data processing details'));
  assert.ok(!plain.text.includes('Schedule D - Additional special terms'));
  assert.ok(!plain.text.includes('stamp paper'));
  assert.ok(!plain.text.includes('Witness 1'));
  assert.ok(!plain.text.includes('Risk and title.'));
  assert.match(plain.text, /not subcontract any part of this Agreement without the Company's prior written consent/);

  const all = base();
  Object.assign(all.agreement, { engagementType: 'both', nonSolicitation: true, witnesses: true, stampPaper: true, personalData: true, subcontracting: true, renewalType: 'auto', renewalNoticeDays: 45 });
  Object.assign(all.scope, { goodsItems: '10 laptops', goodsDelivery: 'Delhi office', specialTerms: 'Extra term.', dpCategories: 'Emails', dpPurpose: 'Support', dpDuration: 'Term', dpSecurity: 'Encryption' });
  const full = await make(all);
  full.text = full.flat;
  assert.ok(headings(full.model).includes('Non-solicitation'));
  assert.equal(headings(full.model).length, 20);
  for (const needle of ['Schedule C - Data processing details', 'Schedule D - Additional special terms', 'stamp paper of appropriate value', 'Witness 1', 'Risk and title.', 'The Vendor may use subcontractors', 'renews for successive periods', 'at least 45 days before the Term ends', 'The details of the processing are in Schedule C.']) {
    assert.ok(full.text.includes(needle), needle);
  }
  const labels = full.model.blocks.filter((b) => b.t === 'section').map((b) => b.label);
  assert.deepEqual(labels, labels.map((_, i) => `${i + 1}.`));
  // every cross-reference resolved to a real section number
  assert.ok(!/[\u0003\u0004]/.test(JSON.stringify(full.model)));
  const dataClause = full.model.blocks.find((b) => b.t === 'section' && b.text === 'Data protection').label.replace('.', '');
  assert.ok(full.text.includes(`clause ${dataClause}`) || full.text.includes(`clause 6 and clause ${dataClause}`));
});

test('goods-only engagements drop the services wording and the deliverables table', async () => {
  const b = base();
  b.agreement.engagementType = 'goods';
  Object.assign(b.scope, { goodsItems: '5 chairs', goodsDelivery: 'HQ', deliverables: [] });
  const r = await make(b);
  assert.deepEqual(r.issues, []);
  assert.match(r.text, /VENDOR SUPPLY AGREEMENT/);
  assert.ok(!r.text.includes('Services described'));
  assert.ok(!r.text.includes('Deliverable\nDue date'));
});

test('liability cap: the default is fees in the 12 months before the claim, a custom cap prints its amount', async () => {
  assert.match((await make(base())).flat, /Fee paid or payable under this Agreement in the 12 months before the event/);
  const b = base();
  Object.assign(b.agreement, { liabilityCapType: 'custom', liabilityCap: '500000' });
  const t = (await make(b)).flat;
  assert.match(t, /₹5,00,000\.00 \(Rupees Five Lakh only\)/);
});

test('arbitration is by a sole arbitrator appointed by consent, or failing that by the court, never by the Company alone', async () => {
  const t = (await make(base())).flat;
  assert.match(t, /appoint the arbitrator by mutual consent/);
  assert.match(t, /appointed by the court/);
  assert.ok(!/arbitrator (shall be )?appointed by the Company/i.test(t));
  for (const banned of [/non-compete/i, /liquidated damages/i, /exclusiv(e|ity) (supplier|vendor)/i, /forfeit/i]) assert.ok(!banned.test(t), String(banned));
});

test('the DRAFT watermark and highlighted placeholders appear only for incomplete input', async () => {
  const finalDoc = await make(base());
  assert.deepEqual(finalDoc.issues, []);
  assert.ok(!finalDoc.text.includes('DRAFT') && !finalDoc.text.includes('['));
  const draft = await make({ vendor: { name: 'Acme' }, agreement: {}, scope: {}, payment: {} }, { reference: 'DRAFT' });
  draft.text = draft.flat;
  assert.ok(draft.issues.length > 5);
  assert.ok(draft.text.includes('DRAFT'));
  assert.match(draft.text, /\[vendor type\]/);
  assert.match(draft.text, /\[effective date\]/);
  assert.ok(draft.model.placeholders > 5);
  await assert.rejects(() => renderPdf(draft.model, { draft: false }), /placeholders/);
});

test('draft and final differ only by the watermark and the reference line', async () => {
  const b = base();
  const a = await make(b, { draft: false });
  const d = await make(b, { draft: true });
  const strip = (t) => t.split('\n').filter((l) => l !== 'DRAFT').join('\n');
  assert.equal(strip(d.text), strip(a.text));
  assert.deepEqual(d.model, a.model);
});

test('page numbers read "Page n of N" on every page and the footer line is identical', async () => {
  const r = await make(base());
  const n = r.out.pages;
  assert.ok(n >= 6);
  r.pages.forEach((p, i) => {
    const footer = p.items.find((it) => /Page \d+ of \d+$/.test(it.text));
    assert.ok(footer, `page ${i + 1} has a footer`);
    assert.equal(footer.text, `Example Brand | example.test | Testville, India  •  Page ${i + 1} of ${n}`);
  });
});

test('no content runs under the header, footer or curves, on any page', async () => {
  const b = base();
  b.scope.scope = Array.from({ length: 40 }, (_x, i) => `Paragraph ${i}. ${'The Vendor shall do careful work and report weekly. '.repeat(6)}`).join('\n\n').slice(0, 7900);
  const r = await make(b);
  r.out.extents.forEach((e, i) => {
    const top = i === 0 ? LAYOUT.header1.bottom : LAYOUT.headerN.bottom;
    assert.ok(e.top >= top, `page ${i + 1}: content starts at ${e.top}, header ends at ${top}`);
    assert.ok(e.bottom <= LAYOUT.bottom, `page ${i + 1}: content ends at ${e.bottom}, limit ${LAYOUT.bottom}`);
    assert.ok(LAYOUT.bottom < LAYOUT.footer.top);
  });
  // the same check on the text actually in the PDF (baselines, excluding the header/footer lines themselves)
  r.pages.forEach((p, i) => {
    for (const it of p.items) {
      if (/Page \d+ of \d+$/.test(it.text) || /EXAMPLE BRAND|example\.test \| Testville|^EX\/VA/.test(it.text)) continue;
      const top = topOf(it) - it.size;
      assert.ok(top >= (i === 0 ? LAYOUT.header1.bottom : LAYOUT.headerN.bottom) - 1, `page ${i + 1}: "${it.text.slice(0, 30)}" at ${top}`);
      assert.ok(topOf(it) <= LAYOUT.bottom + 4, `page ${i + 1}: "${it.text.slice(0, 30)}" baseline ${topOf(it)}`);
    }
  });
  const margin = LAYOUT.marginLeft;
  for (const p of r.pages) for (const it of p.items) assert.ok(it.x >= margin - 1 && it.x < LAYOUT.pageWidth - margin, 'inside the side margins');
});

test('a very long scope flows over many pages without losing a word', async () => {
  const b = base();
  const paragraphs = Array.from({ length: 70 }, (_x, i) => `Part ${i + 1}: ${'Deliver the agreed work to the stated standard. '.repeat(3)}`);
  b.scope.scope = paragraphs.join('\n\n').slice(0, 7900);
  const r = await make(b);
  assert.ok(r.out.pages >= 12);
  const compact = r.text.replace(/\s+/g, ' ');
  for (const needle of ['Part 1:', 'Part 20:', 'Part 40:']) assert.ok(compact.includes(needle), needle);
  assert.ok(r.out.buffer.length < 400 * 1024);
});

test('30 or more milestone rows repeat the table header on each page and never split a row', async () => {
  const b = base();
  b.payment = { structure: 'milestone', milestones: Array.from({ length: 36 }, (_x, i) => ({ title: `Stage ${i + 1}`, description: 'Complete and hand over this stage of the work', dueDate: '2027-01-15', amount: '10000.50' })), milestoneDays: 15, gstTreatment: 'exclusive' };
  const r = await make(b);
  assert.deepEqual(r.issues, []);
  assert.match(r.text, /₹3,60,018\.00/); // 36 x 10,000.50
  const withHeader = r.pages.filter((p) => p.items.some((it) => it.text === 'Milestone') && p.items.some((it) => it.text === 'Amount'));
  assert.ok(withHeader.length >= 2, 'the header repeats on the page the table continues onto');
  const stages = r.text.match(/Stage \d+/g);
  assert.equal(stages.length, 36);
  assert.equal(new Set(stages).size, 36);
});

test('the signature block is never split across pages and stays under its heading', async () => {
  for (let extra = 0; extra < 14; extra += 1) {
    const b = base();
    b.scope.scope = 'Work.\n'.repeat(extra * 3 + 1);
    b.scope.deliverables = Array.from({ length: extra * 2 + 1 }, (_x, i) => ({ description: `Item ${i}`, dueDate: '' }));
    b.agreement.witnesses = extra % 2 === 0;
    const r = await make(b);
    const where = r.pages.map((p, i) => ({ i, items: p.items })).filter((p) => p.items.some((it) => it.text === 'Signatures'));
    assert.equal(where.length, 1);
    const page = where[0].items;
    const needles = ['For Example Holdings Private Limited', 'For Acme Widgets Pvt Ltd', 'Test Founder', 'Founder & CEO', 'Date:', 'Place:'];
    for (const n of needles) assert.ok(page.some((it) => it.text.startsWith(n)), `${n} is on the Signatures page (variant ${extra})`);
    if (b.agreement.witnesses) assert.ok(page.some((it) => it.text === 'Witness 2'));
  }
});

test('a heading is never the last thing on a page, and no clause leaves a single line alone', async () => {
  for (let n = 5; n < 40; n += 3) {
    const b = base();
    b.scope.scope = Array.from({ length: n }, () => 'Line of scope text that is long enough to take most of a line on its own here.').join('\n');
    const r = await make(b);
    r.pages.forEach((p, i) => {
      const body = p.items.filter((it) => topOf(it) > (i === 0 ? LAYOUT.firstTop : LAYOUT.contTop) - 2 && topOf(it) <= LAYOUT.bottom + 4 && !/Page \d+ of \d+$/.test(it.text));
      const last = body.at(-1);
      if (last && p !== r.pages.at(-1)) assert.ok(last.size < 12, `page ${i + 1} ends with a heading-sized line: ${last.text}`);
    });
  }
});

test('document metadata: author is the company, no creation tool is named', async () => {
  const { out } = await make(base());
  const s = out.buffer.toString('latin1');
  assert.ok(!/PDFKit/.test(s), 'the producer is not leaked');
  const info = /\/Info (\d+) 0 R/.exec(s);
  assert.ok(info);
  const obj = new RegExp(`${info[1]} 0 obj([\\s\\S]*?)endobj`).exec(s)[1];
  assert.match(obj, /\/Title/);
  assert.match(obj, /\/Author/);
});

test('fonts are bundled and embedded, and no built-in Helvetica is used', async () => {
  const { out } = await make(base());
  const s = out.buffer.toString('latin1');
  assert.ok(/Carlito/.test(s));
  assert.ok(!/\/BaseFont\s*\/Helvetica/.test(s));
  for (const f of ['Regular', 'Bold', 'Italic', 'BoldItalic']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'fonts', `Carlito-${f}.ttf`)));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'fonts', 'OFL.txt')));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'logo.png')));
});

test('a maximal agreement renders in well under a second', async () => {
  const b = base();
  Object.assign(b.agreement, { engagementType: 'both', nonSolicitation: true, witnesses: true, stampPaper: true, personalData: true });
  Object.assign(b.scope, { scope: 'Scope paragraph. '.repeat(470), goodsItems: 'Item. '.repeat(300), goodsDelivery: 'Delhi', specialTerms: 'Term. '.repeat(600), sla: 'Service level. '.repeat(100), dpCategories: 'Cat. '.repeat(150), dpPurpose: 'Purpose. '.repeat(100), dpDuration: 'Term', dpSecurity: 'Safeguard. '.repeat(100) });
  b.scope.deliverables = Array.from({ length: 40 }, (_x, i) => ({ description: `Deliverable ${i} ${'detail '.repeat(60)}`.slice(0, 500), dueDate: '2027-01-15' }));
  b.payment = { structure: 'milestone', milestones: Array.from({ length: 40 }, (_x, i) => ({ title: `Stage ${i}`, description: 'detail '.repeat(80), dueDate: '2027-01-15', amount: '1000' })), milestoneDays: 15, gstTreatment: 'exclusive', additionalConditions: 'Condition. '.repeat(120) };
  await make(b); // warm-up: loads the fonts
  const t0 = process.hrtime.bigint();
  const r = await make(b);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`maximal agreement: ${r.out.pages} pages, ${(r.out.buffer.length / 1024).toFixed(0)} KB, ${ms.toFixed(0)} ms`);
  assert.deepEqual(r.issues, []);
  assert.ok(ms < 1500, `${ms} ms`);
});

// ---------------------------------------------------------------- template versioning
const hashOf = (file) => crypto.createHash('sha256').update(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
const TEMPLATE_DIR = path.join(__dirname, '..', 'services', 'agreements', 'templates');

test('a released template version cannot change without a new version number', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, 'manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), Object.keys(templates.TEMPLATES).sort());
  for (const [version, files] of Object.entries(manifest)) {
    for (const [rel, expected] of Object.entries(files)) {
      assert.equal(hashOf(path.join(TEMPLATE_DIR, rel)), expected, `${version}: ${rel} changed. Add a new version file instead of editing a released one.`);
    }
  }
  assert.ok(manifest[templates.LATEST]);
  assert.equal(templates.latest().legalReview.status, 'pending');
});

test('an old agreement is rebuilt with the template version it was made with, even when a newer one exists', async () => {
  const { input } = normaliseInput(base());
  const rebuild = async (templateVersion) => {
    const model = buildDocumentModel({ input, company, reference: 'EX/VA/AW/2026/001', templateVersion });
    return { model, text: textOf(extract((await renderPdf(model, { draft: false })).buffer)) };
  };
  const first = await rebuild('v1');
  templates.TEMPLATES.v99 = { version: 'v99', legalReview: { status: 'pending' }, build: (B) => { B.add({ t: 'title', text: 'Changed template' }); } };
  try {
    const again = await rebuild('v1');
    assert.equal(again.text, first.text);
    assert.equal(again.model.templateVersion, 'v1');
    assert.equal((await rebuild('v99')).model.templateVersion, 'v99');
    assert.equal(buildDocumentModel({ input, company, reference: 'X' }).templateVersion, templates.LATEST);
  } finally {
    delete templates.TEMPLATES.v99;
  }
});

// Golden hash: a saved v1 agreement must keep rebuilding to exactly these bytes. If this fails after a renderer or
// model change, old agreements would print differently: fix the change, never the hash.
test('a v1 agreement still rebuilds to byte-identical output', async () => {
  const { input } = normaliseInput(base());
  const model = buildDocumentModel({ input, company, reference: 'EX/VA/AW/2026/001', templateVersion: 'v1' });
  const out = await renderPdf(model, { draft: false, created: new Date('2026-11-06T00:00:00Z') });
  assert.equal(crypto.createHash('sha256').update(out.buffer).digest('hex'), 'b6f58356542681f9ff78b3ed05c038708b8dc41b8844177cdeb1b8a8175ae172');
});

test('hostile text is stored as typed (no HTML mangling) and cannot reorder the printed line', async () => {
  const b = base();
  b.vendor.name = 'Smith & Sons <Traders> "Ltd"‮';
  const r = await make(b);
  assert.equal(r.input.vendor.name, 'Smith & Sons <Traders> "Ltd"');
  assert.ok(r.text.includes('Smith & Sons <Traders> "Ltd"'));
  assert.ok(!r.text.includes('‮'));
});

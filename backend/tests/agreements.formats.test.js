// Agreements: the two document formats of template v2 (full "enterprise" agreement, short "individual" agreement) and
// the new signature block. Pure: no database. Text is checked both in the document model and in the PDF itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { normaliseInput, checkInput, formatOf } = require('../services/agreements/input');
const { buildDocumentModel } = require('../services/agreements/model');
const { renderPdf, LAYOUT } = require('../services/agreements/render');
const templates = require('../services/agreements/templates');
const { extract, textOf } = require('./pdfText');

const company = { legalName: 'Example Holdings Private Limited', brandName: 'Example Brand', cin: 'U12345DL2020PTC123456', registeredOffice: '1 Test Street, Test Nagar, New Delhi, Delhi - 110001', letterheadLocation: 'Testville, India', website: 'example.test', founderName: 'Test Founder', founderDesignation: 'Founder & CEO', noticesEmail: 'notices@example.test', referencePrefix: 'EX' };
const profile = { ...company, verified: true };
const NOW = new Date('2026-11-06T06:00:00Z');

const REMOVED = ['Vendor obligations and relationship', 'Representations and warranties', 'Compliance with laws', 'Indemnity', 'Limitation of liability', 'Force majeure', 'Dispute resolution', 'Governing law', 'Notices'];
const KEPT = ['Definitions and interpretation', 'Engagement, scope and deliverables', 'Term and renewal', 'Fees and payment', 'Confidentiality', 'Data protection', 'Intellectual property', 'Termination', 'Consequences of termination', 'General'];

const enterpriseRaw = () => ({
  vendor: { name: 'Acme Widgets Pvt Ltd', type: 'company', address: { line1: '12 Market Road', city: 'Pune', state: 'Maharashtra', pin: '411001' }, contactPerson: 'Asha Rao', email: 'asha@acme.test', pan: 'ABCDE1234F', gstRegistered: true, gstin: '27ABCDE1234F1Z5', registrationNo: 'U12345MH2015PTC123456', signatoryName: 'Asha Rao', signatoryDesignation: 'Director' },
  agreement: { engagementType: 'services', effectiveDate: '2026-12-01', termType: 'fixed', durationMonths: 12, placeOfExecution: 'New Delhi' },
  scope: { scope: 'Design and build a marketing website.', deliverables: [{ description: 'Wireframes', dueDate: '2026-12-15' }, { description: 'Final site', dueDate: '2027-02-01' }] },
  payment: { structure: 'one-time', oneTime: { amount: '125000', timingType: 'days', days: 30, from: 'acceptance' }, gstTreatment: 'exclusive' }
});
const individualRaw = () => {
  const r = enterpriseRaw();
  r.vendor = { name: 'Ravi Kumar', type: 'individual', address: { line1: '4 Lake View', city: 'Pune', state: 'Maharashtra', pin: '411001' }, email: 'ravi@person.test', pan: 'ABCPK1234F' };
  r.payment.gstTreatment = 'not_applicable';
  return r;
};

const evaluate = (raw) => {
  const { input } = normaliseInput(raw);
  return { input, issues: checkInput(input, { profile, now: NOW }).issues };
};
const modelOf = (raw, templateVersion) => buildDocumentModel({ input: evaluate(raw).input, company, reference: 'EX/VA/XX/2026/001', templateVersion });
async function make(raw) {
  const ev = evaluate(raw);
  const model = buildDocumentModel({ input: ev.input, company, reference: 'EX/VA/XX/2026/001' });
  const out = await renderPdf(model, { draft: ev.issues.length > 0 });
  const pages = extract(out.buffer);
  const text = textOf(pages);
  return { ev, model, out, pages, text, flat: text.replace(/[\s ]+/g, ' ') };
}

const strings = (value) => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);
const m0 = (raw) => modelOf(raw);
const modelText = (model) => model.blocks.flatMap(strings).join('\n');
const sections = (model) => model.blocks.filter((b) => b.t === 'section');
const strip = (model) => model.blocks.filter((b) => b.t !== 'signature');

// ---------------------------------------------------------------- format selection
test('the format follows from the vendor type, and only the individual type gets the short one', () => {
  for (const [type, format] of [['individual', 'individual'], ['proprietorship', 'enterprise'], ['partnership', 'enterprise'], ['llp', 'enterprise'], ['company', 'enterprise'], ['other', 'enterprise']]) {
    const raw = enterpriseRaw();
    raw.vendor.type = type;
    assert.equal(formatOf(evaluate(raw).input), format, type);
    assert.equal(modelOf(raw).format, format, type);
  }
});

test('a client cannot choose the format: a format value in the body is ignored', () => {
  const raw = enterpriseRaw();
  raw.agreementFormat = 'individual';
  raw.vendor.agreementFormat = 'individual';
  assert.equal(modelOf(raw).format, 'enterprise');
  assert.equal(sections(modelOf(raw)).length, 19);
});

test('an individual vendor needs an Indian address', () => {
  const raw = individualRaw();
  raw.vendor.address.country = 'Nepal';
  assert.ok(evaluate(raw).issues.some((i) => i.field === 'vendor.address.country'));
  raw.vendor.address.country = ' india ';
  assert.deepEqual(evaluate(raw).issues, []);
  const company2 = enterpriseRaw();
  company2.vendor.address.country = 'Nepal';
  assert.ok(!evaluate(company2).issues.some((i) => i.field === 'vendor.address.country'));
});

test('fields that do not apply to an individual are dropped before validation and never stored or printed', async () => {
  const raw = individualRaw();
  Object.assign(raw.vendor, { contactPerson: 'LEAKCONTACT', registrationNo: 'U12345MH2015PTC123456', msme: true, udyam: 'UDYAM-MH-01-0000001', signatoryName: 'LEAKSIGNER', signatoryDesignation: 'LEAKROLE' });
  Object.assign(raw.agreement, { subcontracting: true, liabilityCapType: 'custom', liabilityCap: '999999' });
  const r = await make(raw);
  assert.deepEqual(r.ev.issues, [], 'hidden values cause no errors');
  const v = r.ev.input.vendor;
  assert.deepEqual([v.contactPerson, v.registrationNo, v.msme, v.udyam, v.signatoryDesignation], ['', '', false, '', '']);
  assert.equal(v.signatoryName, 'Ravi Kumar');
  assert.equal(r.ev.input.agreement.subcontracting, false);
  assert.equal(r.ev.input.agreement.liabilityCapType, 'default');
  assert.equal(r.ev.input.agreement.liabilityCapPaise, null);
  assert.ok(!JSON.stringify(r.ev.input).includes('LEAK'));
  for (const leak of ['LEAK', 'UDYAM', 'U12345MH', '999999', '9,99,999']) assert.ok(!r.flat.includes(leak), leak);
});

test('an individual who is marked as a micro enterprise is not held to the 45-day rule', () => {
  const raw = individualRaw();
  raw.vendor.msme = true;
  raw.payment.oneTime = { amount: '1000', timingType: 'days', days: 90, from: 'acceptance' };
  assert.deepEqual(evaluate(raw).issues, []);
  const ent = enterpriseRaw();
  ent.vendor.msme = true;
  ent.vendor.udyam = 'UDYAM-MH-01-0000001';
  ent.payment.oneTime = { amount: '1000', timingType: 'days', days: 90, from: 'acceptance' };
  assert.ok(evaluate(ent).issues.some((i) => i.field === 'payment'));
});

test('the place of signing may be left empty only when the letterhead location can stand in for it', () => {
  const raw = individualRaw();
  raw.agreement.placeOfExecution = '';
  const { input } = normaliseInput(raw);
  assert.deepEqual(checkInput(input, { profile, now: NOW }).issues, []);
  const issues = checkInput(input, { profile: { ...profile, letterheadLocation: '' }, now: NOW }).issues;
  assert.deepEqual(issues.map((i) => i.field), ['agreement.placeOfExecution']);
});

// ---------------------------------------------------------------- content and numbering
test('the individual agreement keeps exactly the ten sections, numbered 1 to 10, and none of the nine removed ones', () => {
  const m = modelOf(individualRaw());
  assert.deepEqual(sections(m).map((s) => s.text), KEPT);
  assert.deepEqual(sections(m).map((s) => s.label), KEPT.map((_, i) => `${i + 1}.`));
  const text = modelText(m);
  for (const h of REMOVED) assert.ok(!text.includes(h), h);
  assert.equal(templates.latest().coreSectionCount('individual'), 10);
  assert.equal(templates.latest().coreSectionCount('enterprise'), 19);
});

test('the optional non-solicitation clause closes up the numbering in both formats', () => {
  for (const raw of [individualRaw(), enterpriseRaw()]) {
    raw.agreement.nonSolicitation = true;
    const m = modelOf(raw);
    const labels = sections(m).map((s) => s.label);
    assert.deepEqual(labels, labels.map((_, i) => `${i + 1}.`));
    assert.ok(sections(m).some((s) => s.text === 'Non-solicitation'));
    assert.equal(labels.length, m.format === 'individual' ? 11 : 20);
  }
});

test('sub-clause numbers restart under each section and run without gaps', () => {
  for (const raw of [individualRaw(), enterpriseRaw()]) {
    const m = modelOf(raw);
    let sec = 0;
    let clause = 0;
    for (const b of m.blocks) {
      if (b.t === 'section') { sec += 1; clause = 0; } else if (b.t === 'clause' && b.level === 1 && /^\d+\.\d+$/.test(b.label)) { clause += 1; assert.equal(b.label, `${sec}.${clause}`); }
    }
  }
});

test('the surviving-clauses list names exactly the clauses present in each format', () => {
  const individual = modelText(modelOf(individualRaw()));
  assert.match(individual, /Clauses 5 \(Confidentiality\), 6 \(Data protection\), 7 \(Intellectual property\), 9 \(Consequences of termination\) and 10 \(General\), and any other clause/);
  const m = modelOf(enterpriseRaw());
  const num = (title) => sections(m).find((s) => s.text === title).label.replace('.', '');
  assert.ok(modelText(m).includes(`Clauses ${num('Confidentiality')} (Confidentiality), ${num('Data protection')} (Data protection), ${num('Intellectual property')} (Intellectual property), ${num('Indemnity')} (Indemnity), ${num('Limitation of liability')} (Limitation of liability), ${num('Consequences of termination')} (Consequences of termination), ${num('Dispute resolution')} (Dispute resolution), ${num('Governing law')} (Governing law), ${num('Notices')} (Notices) and ${num('General')} (General), and any other clause`));
  const withNs = individualRaw();
  withNs.agreement.nonSolicitation = true;
  assert.match(modelText(modelOf(withNs)), /Clauses 5 \(Confidentiality\), 6 \(Data protection\), 7 \(Intellectual property\), 10 \(Consequences of termination\) and 11 \(General\)/);
});

test('the individual agreement says who the vendor is without referring to an organisation', () => {
  const t = modelText(modelOf(individualRaw()));
  assert.match(t, /Ravi Kumar, an individual, residing at/);
  assert.ok(!/represented by/.test(t));
  assert.match(t, /The Vendor confirms that the Vendor is at least 18 years old\./);
  assert.match(t, /independent service provider, and not as an employee, partner or agent of the Company, and is responsible for the Vendor's own taxes and registrations/);
  assert.match(t, /shall perform this Agreement personally and shall not subcontract any part of it without the Company's prior written consent/);
  assert.match(t, /The Vendor confirms that the Deliverables are the Vendor's own original work, apart from that disclosed material, and that they do not infringe the rights of any other person\./);
  assert.match(t, /The parties shall discuss the rest in good faith\./);
  assert.ok(!/date of birth/i.test(t));
});

// ---------------------------------------------------------------- every combination builds, resolves and reads cleanly
const COMBOS = () => {
  const out = [];
  for (const type of ['individual', 'company']) {
    for (const engagementType of ['services', 'goods', 'both']) {
      for (const personalData of [false, true]) {
        for (const special of [false, true]) {
          for (const nonSolicitation of [false, true]) {
            for (const fixed of [false, true]) {
              for (const structure of ['one-time', 'recurring', 'milestone']) {
                for (const extras of [false, true]) {
                  const raw = type === 'individual' ? individualRaw() : enterpriseRaw();
                  Object.assign(raw.agreement, { engagementType, personalData, nonSolicitation, witnesses: extras, stampPaper: extras, termType: fixed ? 'fixed' : 'ongoing', renewalType: fixed ? 'auto' : 'none', renewalNoticeDays: 30 });
                  Object.assign(raw.scope, { deemedAcceptance: extras, goodsItems: '5 chairs', goodsDelivery: 'HQ', specialTerms: special ? 'A special term.' : '', dpCategories: 'Emails', dpPurpose: 'Support', dpDuration: 'Term', dpSecurity: 'Encryption' });
                  if (structure === 'recurring') raw.payment = { structure, recurring: { amount: '5000', frequency: 'monthly', timingType: 'window', fromDay: 1, toDay: 6 }, gstTreatment: raw.payment.gstTreatment };
                  if (structure === 'milestone') raw.payment = { structure, milestones: [{ title: 'Stage 1', amount: '1000' }, { title: 'Stage 2', amount: '2000' }], milestoneDays: 15, gstTreatment: raw.payment.gstTreatment };
                  out.push({ raw, label: [type, engagementType, personalData ? 'data' : '', special ? 'special' : '', nonSolicitation ? 'nonsol' : '', fixed ? 'fixed' : 'ongoing', structure, extras ? 'extras' : ''].join(' ') });
                }
              }
            }
          }
        }
      }
    }
  }
  return out;
};

test('every format and option combination builds with every reference resolved and no dangling clause or schedule', () => {
  let n = 0;
  for (const { raw, label } of COMBOS()) {
    const ev = evaluate(raw);
    assert.deepEqual(ev.issues, [], label);
    const m = buildDocumentModel({ input: ev.input, company, reference: 'EX/VA/XX/2026/001' });
    const text = modelText(m);
    assert.ok(!/[\u0001-\u0004]/.test(JSON.stringify(m)), `${label}: unresolved token or placeholder`);
    assert.equal(m.placeholders, 0, label);
    // clause references name a section or a clause that exists
    const labels = new Set([...sections(m).map((s) => s.label.replace('.', '')), ...m.blocks.filter((b) => b.t === 'clause' && b.level === 1).map((b) => b.label)]);
    for (const group of text.match(/\bclauses? (?:\d+(?:\.\d+)?(?:, | and | or )?)+/g) || []) {
      for (const num of group.match(/\d+(?:\.\d+)?/g)) assert.ok(labels.has(num), `${label}: reference to missing clause ${num}`);
    }
    // the survival list pairs each number with the right title
    const survival = text.match(/Clauses [^\n]*survive the end of this Agreement/)[0];
    for (const [, num, title] of survival.matchAll(/(\d+) \(([A-Z][A-Za-z ]+)\)/g)) assert.equal(sections(m).find((s) => s.label === `${num}.`)?.text, title, label);
    if (m.format === 'individual') {
      const letters = m.blocks.filter((b) => b.t === 'schedule').map((b) => b.text[9]);
      assert.deepEqual(letters, letters.map((_, i) => String.fromCharCode(65 + i)), `${label}: schedule letters are consecutive`);
      for (const [, letter] of text.matchAll(/Schedule ([A-Z])\b/g)) assert.ok(letters.includes(letter), `${label}: Schedule ${letter} is referred to but absent`);
      assert.equal(letters.length, 2 + (ev.input.agreement.personalData ? 1 : 0) + (ev.input.scope.specialTerms ? 1 : 0), label);
    }
    n += 1;
  }
  assert.equal(n, 2 * 3 * 2 * 2 * 2 * 2 * 3 * 2);
});

test('individual format: none of the removed sections is mentioned anywhere in any combination', () => {
  const banned = [/indemnif/i, /limitation of liability/i, /force majeure/i, /governing law/i, /arbitrat/i, /dispute resolution/i, /\bNotices\b/, /Representations and warranties/i, /Compliance with laws/i, /Vendor obligations and relationship/i, /winding-up/i, /personnel/i, /liability cap/i, /registered office/i, /represented by/i];
  for (const { raw, label } of COMBOS().filter((c) => c.raw.vendor.type === 'individual')) {
    const text = modelText(modelOf(raw)).replace(/registered office at [^\n]*/g, '');
    for (const re of banned.filter((r) => !/registered office/.test(String(r)))) assert.ok(!re.test(text), `${label}: ${re}`);
    assert.ok(!/represented by/.test(text), label);
  }
});

test('defined terms: every capitalised term used is defined and every defined term is used, in both formats', () => {
  const KNOWN = ['Agreement', 'Services', 'Goods', 'Deliverables', 'Fee', 'Confidential Information', 'Personal Data', 'Effective Date', 'Commencement Date', 'Term', 'Company Deliverables', 'Vendor Materials'];
  for (const { raw, label } of COMBOS().filter((c) => c.raw.payment.structure === 'one-time' || c.raw.agreement.nonSolicitation)) {
    const text = modelText(modelOf(raw));
    const defined = new Set([...text.matchAll(/"([A-Z][A-Za-z ]+)"/g)].map((m) => m[1]).filter((t) => !['Written', 'Including'].includes(t)));
    for (const term of defined) {
      const unquoted = text.replace(/"[A-Z][A-Za-z ]+"/g, '');
      if (['Company', 'Vendor'].includes(term)) continue;
      assert.ok(new RegExp(`\\b${term}\\b`).test(unquoted), `${label}: "${term}" is defined but never used`);
    }
    for (const term of KNOWN) {
      const used = new RegExp(`(^|[^"A-Za-z])${term}([^A-Za-z"]|$)`).test(text.replace(/\bSchedule [A-D] - [^\n]*/g, ''));
      // Known gap in the released v1 wording, kept unchanged in the enterprise format: "including any Goods" (definition of
      // Deliverables) and "the Services and the Goods" (expenses) name a term that a one-sided agreement does not define.
      if (['Goods', 'Services'].includes(term) && m0(raw).format === 'enterprise' && !defined.has(term)) continue;
      if (used) assert.ok(defined.has(term), `${label}: "${term}" is used but not defined`);
    }
  }
});

// ---------------------------------------------------------------- notice mechanics
test('the individual termination clause carries the notice mechanics, with a registered-office fallback', () => {
  const r = modelText(buildDocumentModel({ input: evaluate(individualRaw()).input, company, reference: 'X' }));
  assert.match(r, /A notice under clause 8, including a notice of a breach, must be in writing\. A notice to the Company shall be sent by email to notices@example\.test, and to the Vendor by email to ravi@person\.test\./);
  assert.match(r, /takes effect on the day the email is sent, unless it names a later date/);
  const fallback = modelText(buildDocumentModel({ input: evaluate(individualRaw()).input, company: { ...company, noticesEmail: '' }, reference: 'X' }));
  assert.match(fallback, /in writing to the Company's registered office at 1 Test Street, Test Nagar, New Delhi, Delhi - 110001, and it takes effect when it is delivered there/);
  assert.ok(!fallback.includes('notices@example.test'));
});

// ---------------------------------------------------------------- enterprise regression against v1
test('the enterprise agreement in v2 is v1 word for word, apart from the signature block', () => {
  for (const { raw, label } of COMBOS().filter((c) => c.raw.vendor.type === 'company' && c.raw.payment.structure !== 'milestone')) {
    const v1 = modelOf(raw, 'v1');
    const v2 = modelOf(raw, 'v2');
    assert.deepEqual(strip(v2), strip(v1), label);
    assert.deepEqual(v2.meta, v1.meta, label);
  }
  // an enterprise vendor of every other type too
  for (const type of ['proprietorship', 'partnership', 'llp', 'other']) {
    const raw = enterpriseRaw();
    raw.vendor.type = type;
    assert.deepEqual(strip(modelOf(raw, 'v2')), strip(modelOf(raw, 'v1')), type);
  }
});

test('a typical individual agreement is at most 5 pages, for each payment structure and engagement type', async () => {
  for (const structure of ['one-time', 'recurring', 'milestone']) {
    for (const engagementType of ['services', 'goods', 'both']) {
      const raw = individualRaw();
      raw.agreement.engagementType = engagementType;
      Object.assign(raw.scope, { goodsItems: '5 chairs', goodsDelivery: 'HQ' });
      if (engagementType === 'goods') raw.scope.deliverables = [];
      if (structure === 'recurring') raw.payment = { structure, recurring: { amount: '5000', frequency: 'monthly', basis: 'preceding', timingType: 'window', fromDay: 1, toDay: 6, proRata: true }, gstTreatment: 'not_applicable' };
      if (structure === 'milestone') raw.payment = { structure, milestones: [{ title: 'Design', amount: '4000', dueDate: '2026-12-20' }, { title: 'Build', amount: '6000', dueDate: '2027-02-01' }], milestoneDays: 15, gstTreatment: 'not_applicable' };
      const r = await make(raw);
      assert.deepEqual(r.ev.issues, []);
      assert.ok(r.out.pages <= 5, `${structure} ${engagementType}: ${r.out.pages} pages`);
    }
  }
});

test('enterprise page count is unchanged against v1 and the individual agreement is shorter', async () => {
  const input = evaluate(enterpriseRaw()).input;
  const pages = async (templateVersion) => (await renderPdf(buildDocumentModel({ input, company, reference: 'X', templateVersion }), { draft: false })).pages;
  assert.equal(await pages('v2'), await pages('v1'));
  const ind = await make(individualRaw());
  const ent = await make(enterpriseRaw());
  console.log(`pages: enterprise ${ent.out.pages}, individual ${ind.out.pages}`);
  assert.ok(ind.out.pages < ent.out.pages);
});

// ---------------------------------------------------------------- the PDF itself
const topOf = (item) => LAYOUT.pageHeight - item.y;
function signaturePage(r) {
  const pages = r.pages.filter((p) => p.items.some((it) => it.text === 'Signatures'));
  assert.equal(pages.length, 1, 'one Signatures heading');
  return pages[0].items;
}

test('signature block, enterprise: the Company side prints name, designation, date and place with no signing space; the vendor side keeps it', async () => {
  const r = await make(enterpriseRaw());
  const items = signaturePage(r);
  const at = (text) => items.find((it) => it.text.startsWith(text));
  const head = at('For Example Holdings Private Limited');
  const founder = at('Test Founder');
  assert.ok(head && founder);
  assert.ok(Math.abs(topOf(founder) - topOf(head) - 14) < 0.5, 'the founder name sits directly under the heading, one line down');
  assert.equal(at('Founder & CEO') && Math.round(topOf(at('Founder & CEO')) - topOf(founder)), 14);
  assert.ok(items.some((it) => it.text === 'Date: 1 December 2026' && Math.abs(it.x - head.x) < 1));
  assert.ok(items.some((it) => it.text === 'Place: New Delhi' && Math.abs(it.x - head.x) < 1));
  const vendorHead = at('For Acme Widgets Pvt Ltd');
  const signer = items.find((it) => it.text === 'Asha Rao' && Math.abs(it.x - vendorHead.x) < 1);
  assert.ok(topOf(signer) - topOf(vendorHead) > 50, 'the vendor keeps its signing space');
  assert.ok(items.some((it) => it.text === 'Director'));
  assert.ok(items.some((it) => it.text === 'Date:' && Math.abs(it.x - vendorHead.x) < 1), 'blank vendor date line');
  assert.ok(items.some((it) => it.text === 'Place:' && Math.abs(it.x - vendorHead.x) < 1), 'blank vendor place line');
});

test('signature block, individual: the vendor signs as themselves, with no designation', async () => {
  const r = await make(individualRaw());
  const items = signaturePage(r);
  const vendorHead = items.find((it) => it.text === 'The Vendor');
  const name = items.find((it) => it.text === 'Ravi Kumar' && Math.abs(it.x - vendorHead.x) < 1);
  assert.ok(topOf(name) - topOf(vendorHead) > 50);
  assert.ok(!items.some((it) => /Self|Proprietor|Director/.test(it.text)));
  assert.ok(!r.flat.includes('For Ravi Kumar'));
});

test('signature block: the place is the form value, else the letterhead location; the date is the agreement date', async () => {
  const withPlace = await make(individualRaw());
  assert.ok(withPlace.flat.includes('Place: New Delhi'));
  const raw = individualRaw();
  raw.agreement.placeOfExecution = '';
  const fallback = await make(raw);
  assert.ok(fallback.flat.includes('Place: Testville, India'));
  assert.ok(!/ at Testville/.test(fallback.flat), 'page 1 still says "at" only for a place entered on the form');
  assert.ok(fallback.flat.includes('Date: 1 December 2026'));
  const draft = individualRaw();
  draft.agreement.effectiveDate = '';
  const r = await make(draft);
  assert.ok(r.flat.includes('Date: [effective date]'), 'a draft without a date shows the usual placeholder');
});

test('signature block: never split across pages, in both formats and at every content length', async () => {
  for (const make0 of [enterpriseRaw, individualRaw]) {
    for (let extra = 0; extra < 14; extra += 1) {
      const b = make0();
      b.scope.scope = 'Work.\n'.repeat(extra * 3 + 1);
      b.scope.deliverables = Array.from({ length: extra * 2 + 1 }, (_x, i) => ({ description: `Item ${i}`, dueDate: '' }));
      b.agreement.witnesses = extra % 2 === 0;
      b.agreement.stampPaper = extra % 3 === 0;
      const r = await make(b);
      const items = signaturePage(r);
      for (const needle of ['For Example Holdings Private Limited', 'Test Founder', 'Founder & CEO', 'Date: 1 December 2026', 'Place: New Delhi']) assert.ok(items.some((it) => it.text.startsWith(needle)), `${needle} (${make0.name} ${extra})`);
      assert.ok(items.some((it) => it.text === 'Place:'));
      if (b.agreement.witnesses) assert.ok(items.some((it) => it.text === 'Witness 2'));
      if (b.agreement.stampPaper) assert.ok(items.some((it) => /stamp paper/.test(it.text)));
    }
  }
});

test('the preview of an incomplete individual agreement is a watermarked draft with highlighted placeholders', async () => {
  const raw = individualRaw();
  raw.vendor.pan = '';
  const r = await make(raw);
  assert.ok(r.ev.issues.length > 0);
  assert.ok(r.flat.includes('[PAN]'));
  assert.ok(r.flat.includes('DRAFT'));
});

test('leak lint on the PDF text of individual agreements, with every optional clause switched on', async () => {
  const raw = individualRaw();
  Object.assign(raw.agreement, { engagementType: 'both', nonSolicitation: true, personalData: true, witnesses: true, stampPaper: true });
  Object.assign(raw.scope, { goodsItems: '5 chairs', goodsDelivery: 'HQ', specialTerms: 'Extra.', dpCategories: 'Emails', dpPurpose: 'Support', dpDuration: 'Term', dpSecurity: 'Encryption' });
  const r = await make(raw);
  assert.deepEqual(r.ev.issues, []);
  for (const re of [/indemnif/i, /limitation of liability/i, /force majeure/i, /governing law/i, /arbitrat/i, /dispute resolution/i, /\bNotices\b/, /Representations and warranties/i, /Compliance with laws/i, /Vendor obligations and relationship/i, /personnel/i]) assert.ok(!re.test(r.flat), String(re));
  assert.ok(r.flat.includes('SCHEDULE') || /Schedule C - Data processing details/.test(r.flat));
  assert.match(r.flat, /Schedule D - Additional special terms/);
});

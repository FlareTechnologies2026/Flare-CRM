// Agreements: pure functions (no database). Formatting, amount in words, text hygiene, input rules and payment wording.
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatINR, amountInWords, groupIndian, formatDate, ordinal, addMonthsKey, termEndKey } = require('../services/agreements/format');
const { cleanText } = require('../services/agreements/text');
const { normaliseInput, checkInput, maxPaymentDaysFromAcceptance } = require('../services/agreements/input');
const { feeSentence, timingSentences, paymentTerms } = require('../services/agreements/templates/vendor/payment');
const { supportsText } = require('../services/agreements/fonts');
const { initialsOf } = require('../services/agreements');

const NOW = new Date('2026-11-06T06:00:00Z');
const profile = { legalName: 'Example Holdings Private Limited', cin: 'U12345DL2020PTC123456', registeredOffice: '1 Test Street, New Delhi', letterheadLocation: 'Testville, India', founderName: 'Test Founder', founderDesignation: 'Founder', referencePrefix: 'EX', verified: true };

const valid = (over = {}) => {
  const b = {
    vendor: { name: 'Acme Widgets Pvt Ltd', type: 'company', address: { line1: '12 Market Road', city: 'Pune', state: 'Maharashtra', pin: '411001' }, contactPerson: 'Asha Rao', email: 'asha@acme.test', pan: 'ABCDE1234F', gstRegistered: true, gstin: '27ABCDE1234F1Z5', registrationNo: 'U12345MH2015PTC123456', signatoryName: 'Asha Rao', signatoryDesignation: 'Director' },
    agreement: { engagementType: 'services', effectiveDate: '2026-12-01', termType: 'fixed', durationMonths: 12 },
    scope: { scope: 'Build a website.', deliverables: [{ description: 'Site', dueDate: '2027-01-15' }] },
    payment: { structure: 'one-time', oneTime: { amount: '125000', timingType: 'days', days: 30, from: 'acceptance' }, gstTreatment: 'exclusive' }
  };
  for (const [k, v] of Object.entries(over)) b[k] = { ...b[k], ...v };
  return b;
};
const evaluate = (raw) => {
  const { input, problems } = normaliseInput(raw);
  const { issues, warnings } = checkInput(input, { profile, now: NOW });
  return { input, issues: [...problems, ...issues], warnings };
};
const fields = (raw) => evaluate(raw).issues.map((i) => i.field);
const ctx = { v: (x, label) => (x === '' || x === null || x === undefined ? `[${label}]` : String(x)), ref: (id) => `<${id}>` };

test('Indian grouping, rupee sign and amounts in words', () => {
  assert.equal(formatINR(12500000), '₹1,25,000.00');
  assert.equal(formatINR(5), '₹0.05');
  assert.equal(formatINR(1000000000000), '₹10,00,00,00,000.00');
  assert.equal(groupIndian('123456789'), '12,34,56,789');
  assert.equal(amountInWords(12500000), 'Rupees One Lakh Twenty-Five Thousand only');
  assert.equal(amountInWords(12500050), 'Rupees One Lakh Twenty-Five Thousand and Fifty Paise only');
  assert.equal(amountInWords(100000000), 'Rupees Ten Lakh only');
  assert.equal(amountInWords(25000000000), 'Rupees Twenty-Five Crore only');
  assert.equal(amountInWords(250000000000), 'Rupees Two Hundred Fifty Crore only');
  assert.equal(amountInWords(100), 'Rupees One only');
  assert.equal(amountInWords(5), 'Rupees Zero and Five Paise only');
  assert.equal(amountInWords(1234500), 'Rupees Twelve Thousand Three Hundred Forty-Five only');
});

test('dates, ordinals and month arithmetic', () => {
  assert.equal(formatDate('2026-11-06'), '6 November 2026');
  assert.equal(formatDate('2026-02-31'), '');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '28th']);
  assert.equal(addMonthsKey('2026-01-31', 1), '2026-02-28');
  assert.equal(termEndKey('2026-12-01', 12), '2027-11-30');
  assert.equal(termEndKey('2026-12-15', 1), '2027-01-14');
});

test('text hygiene removes hidden and bidirectional characters but keeps &, < and quotes', () => {
  assert.equal(cleanText('  A‮b​c\u0000d  '), 'Abcd');
  assert.equal(cleanText('a   b\n\n\n\nc\r\nd'), 'a b\n\nc\nd');
  assert.equal(cleanText('Tom & Jerry <ltd> "x"'), 'Tom & Jerry <ltd> "x"');
  assert.equal(cleanText('é'), 'é'); // NFC
  assert.equal(cleanText('\u0001x\u0003'), 'x'); // the renderer's sentinels can never come from a user
});

test('the font prints Latin text and the rupee sign but refuses Devanagari', () => {
  assert.ok(supportsText('Rupees ₹ 1,25,000 café – “quoted” •'));
  assert.ok(!supportsText('नमस्ते'));
});

test('a complete valid form has no issues; a past effective date is only a warning', () => {
  assert.deepEqual(evaluate(valid()).issues, []);
  const past = evaluate(valid({ agreement: { effectiveDate: '2026-10-01' } }));
  assert.deepEqual(past.issues, []);
  assert.equal(past.warnings.length, 1);
});

test('each mandatory field, when missing, is reported against its own field', () => {
  const mandatory = {
    'vendor.name': (b) => { b.vendor.name = ''; }, 'vendor.type': (b) => { b.vendor.type = ''; },
    'vendor.address.line1': (b) => { b.vendor.address.line1 = ''; }, 'vendor.address.city': (b) => { b.vendor.address.city = ''; },
    'vendor.address.state': (b) => { b.vendor.address.state = ''; }, 'vendor.address.pin': (b) => { b.vendor.address.pin = ''; },
    'vendor.contactPerson': (b) => { b.vendor.contactPerson = ''; }, 'vendor.email': (b) => { b.vendor.email = ''; },
    'vendor.pan': (b) => { b.vendor.pan = ''; }, 'vendor.gstin': (b) => { b.vendor.gstin = ''; },
    'vendor.registrationNo': (b) => { b.vendor.registrationNo = ''; },
    'vendor.signatoryName': (b) => { b.vendor.signatoryName = ''; }, 'vendor.signatoryDesignation': (b) => { b.vendor.signatoryDesignation = ''; },
    'agreement.engagementType': (b) => { b.agreement.engagementType = ''; }, 'agreement.effectiveDate': (b) => { b.agreement.effectiveDate = ''; },
    'agreement.termType': (b) => { b.agreement.termType = ''; }, 'scope.scope': (b) => { b.scope.scope = ''; },
    'scope.deliverables': (b) => { b.scope.deliverables = []; }, 'payment.structure': (b) => { b.payment.structure = ''; },
    'payment.oneTime.amount': (b) => { b.payment.oneTime.amount = ''; }, 'payment.oneTime.days': (b) => { b.payment.oneTime.days = ''; }
  };
  for (const [field, mutate] of Object.entries(mandatory)) {
    const b = valid();
    mutate(b);
    assert.ok(fields(b).includes(field), `${field} should be reported`);
  }
});

test('format rules: PAN, GSTIN (and its PAN and state code), CIN, LLPIN, Udyam, PIN, email', () => {
  const bad = (path, value, expectField) => {
    const b = valid();
    const keys = path.split('.');
    let o = b;
    keys.slice(0, -1).forEach((k) => { o = o[k]; });
    o[keys.at(-1)] = value;
    assert.ok(fields(b).includes(expectField || path), `${path}=${value}`);
  };
  bad('vendor.pan', 'abcde12345');
  bad('vendor.gstin', '27ABCDE1234F1Z');
  bad('vendor.gstin', '99ABCDE1234F1Z5'.replace('99', '50'));
  bad('vendor.gstin', '27ZZZZZ9999Z1Z5'); // PAN inside the GSTIN does not match
  bad('vendor.registrationNo', 'X12345MH2015PTC123456');
  bad('vendor.address.pin', '12345');
  bad('vendor.email', 'not-an-email');
  const llp = valid({ vendor: { type: 'llp', registrationNo: 'AAB-1234' } });
  assert.deepEqual(evaluate(llp).issues, []);
  bad('vendor.phone', '12');
  const msme = valid({ vendor: { msme: true, udyam: 'UDYAM-MH-12-1234567' } });
  assert.ok(!fields(msme).includes('vendor.udyam'));
  msme.vendor.udyam = 'UDYAM-12345';
  assert.ok(fields(msme).includes('vendor.udyam'));
});

test('a proprietorship gets a default signatory designation; an individual signs as themselves, with no designation or contact person', () => {
  const p = valid({ vendor: { type: 'proprietorship', signatoryDesignation: '', registrationNo: '' } });
  assert.equal(normaliseInput(p).input.vendor.signatoryDesignation, 'Proprietor');
  const i = valid({ vendor: { type: 'individual', signatoryDesignation: '', contactPerson: '', registrationNo: '' } });
  assert.equal(normaliseInput(i).input.vendor.signatoryDesignation, '');
  assert.equal(normaliseInput(i).input.vendor.signatoryName, normaliseInput(i).input.vendor.name);
  assert.ok(!fields(i).includes('vendor.contactPerson'));
});

test('dates: end before start, deliverable after the term, commencement before the effective date', () => {
  assert.ok(fields(valid({ agreement: { durationMonths: null, endDate: '2026-11-30' } })).includes('agreement.endDate'));
  assert.ok(fields(valid({ agreement: { commencementDate: '2026-11-01' } })).includes('agreement.commencementDate'));
  const b = valid();
  b.scope.deliverables = [{ description: 'Late', dueDate: '2030-01-01' }];
  assert.ok(fields(b).includes('scope.deliverables.0.dueDate'));
});

test('money: rupees to paise, two decimals at most, above zero, under the maximum', () => {
  assert.equal(normaliseInput(valid({ payment: { oneTime: { amount: '1,25,000.5', timingType: 'days', days: 1 } } })).input.payment.oneTime.amountPaise, 12500050);
  for (const amount of ['12.345', 'abc', '-5']) assert.ok(fields(valid({ payment: { oneTime: { amount, timingType: 'days', days: 1 } } })).includes('payment.oneTime.amount'), amount);
  assert.ok(fields(valid({ payment: { oneTime: { amount: '0', timingType: 'days', days: 1 } } })).includes('payment.oneTime.amount'));
  assert.ok(fields(valid({ payment: { oneTime: { amount: '99999999999', timingType: 'days', days: 1 } } })).includes('payment.oneTime.amount'));
});

test('recurring windows: day 1 to 28 only, first day not after the last, "last day" is explicit', () => {
  const rec = (r) => valid({ payment: { structure: 'recurring', recurring: { amount: '1000', frequency: 'monthly', timingType: 'window', ...r }, gstTreatment: 'exclusive' } });
  assert.deepEqual(fields(rec({ fromDay: 1, toDay: 6 })), []);
  assert.ok(fields(rec({ fromDay: 25, toDay: 5 })).includes('payment.recurring.toDay'));
  assert.ok(fields(rec({ fromDay: 1, toDay: 31 })).includes('payment.recurring.toDay'));
  assert.ok(fields(rec({ fromDay: 0, toDay: 5 })).includes('payment.recurring.fromDay'));
  assert.deepEqual(fields(rec({ fromDay: 25, toLast: true })), []);
  assert.ok(fields(valid({ payment: { structure: 'recurring', recurring: { amount: '1000', frequency: 'quarterly', timingType: 'window', fromDay: 1, toDay: 5 }, gstTreatment: 'exclusive' } })).includes('payment.recurring.timingType'));
});

test('milestones: sum is the total, dates stay in the term, at least one row', () => {
  const m = valid({ payment: { structure: 'milestone', milestones: [{ title: 'A', amount: '100.10', dueDate: '2027-01-01' }, { title: 'B', amount: '200', dueDate: '2030-01-01' }], milestoneDays: 15, gstTreatment: 'exclusive' } });
  const ev = evaluate(m);
  assert.deepEqual(ev.issues.map((i) => i.field), ['payment.milestones.1.dueDate']);
  assert.match(feeSentence(ev.input, ctx), /₹300\.10 \(Rupees Three Hundred and Ten Paise only\)/);
  assert.ok(fields(valid({ payment: { structure: 'milestone', milestones: [], milestoneDays: 15, gstTreatment: 'exclusive' } })).includes('payment.milestones'));
});

test('micro and small enterprise guard: no payment later than 45 days after acceptance', () => {
  const ms = (over, pay) => valid({ vendor: { msme: true, udyam: 'UDYAM-MH-12-1234567' }, scope: over, payment: pay });
  const days = (d) => ({ structure: 'one-time', oneTime: { amount: '100', timingType: 'days', days: d, from: 'acceptance' }, gstTreatment: 'exclusive' });
  assert.deepEqual(fields(ms({ acceptanceDays: 7 }, days(30))), []);
  assert.ok(fields(ms({ acceptanceDays: 7 }, days(40))).includes('payment'));
  assert.ok(fields(ms({ acceptanceDays: 30 }, days(30))).includes('payment'));
  const dated = { structure: 'one-time', oneTime: { amount: '100', timingType: 'date', date: '2027-01-01' }, gstTreatment: 'exclusive' };
  assert.ok(fields(ms({}, dated)).includes('payment'));
  const window = (to) => ({ structure: 'recurring', recurring: { amount: '100', frequency: 'monthly', timingType: 'window', fromDay: 1, toDay: to }, gstTreatment: 'exclusive' });
  assert.deepEqual(fields(ms({ acceptanceDays: 7 }, window(6))), []);
  assert.ok(fields(ms({ acceptanceDays: 30 }, window(28))).includes('payment'));
  // a non-micro vendor is not limited
  assert.deepEqual(fields(valid({ scope: { acceptanceDays: 30 }, payment: days(90) })), []);
  assert.equal(maxPaymentDaysFromAcceptance(normaliseInput(ms({ acceptanceDays: 7 }, days(30))).input), 37);
});

test('Indic text and other unsupported characters are refused with a clear message', () => {
  const b = valid();
  b.vendor.name = 'आचार्य Ltd';
  const issue = evaluate(b).issues.find((i) => i.field === 'vendor.name');
  assert.ok(issue);
  assert.match(issue.message, /cannot be printed/);
  assert.ok(!issue.message.includes('आचार्य'), 'messages never echo what was typed');
});

test('GST rules: GST can only be charged when the vendor is registered', () => {
  const b = valid({ vendor: { gstRegistered: false, gstin: '' } });
  assert.ok(fields(b).includes('payment.gstTreatment')); // still "exclusive"
  b.payment.gstTreatment = 'not_applicable';
  assert.deepEqual(fields(b), []);
});

test('payment wording: one-time, every timing', () => {
  const w = (pay, over) => { const { input } = normaliseInput(valid({ payment: pay, ...over })); return [feeSentence(input, ctx), ...timingSentences(input, ctx)]; };
  assert.deepEqual(w({ structure: 'one-time', oneTime: { amount: '125000', timingType: 'date', date: '2027-03-15' } }), [
    'The total fee for the Services is ₹1,25,000.00 (Rupees One Lakh Twenty-Five Thousand only) (the "Fee").',
    'The Company shall pay the Fee on or before 15 March 2027.'
  ]);
  assert.equal(w({ structure: 'one-time', oneTime: { amount: '1', timingType: 'days', days: 30, from: 'invoice' } })[1], 'The Company shall pay the Fee within 30 days of receiving a valid tax invoice from the Vendor.');
  assert.equal(w({ structure: 'one-time', oneTime: { amount: '1', timingType: 'days', days: 15, from: 'acceptance' } })[1], "The Company shall pay the Fee within 15 days of the Company's written acceptance of the Deliverables under clause <acceptance>.");
  assert.equal(w({ structure: 'one-time', oneTime: { amount: '1', timingType: 'days', days: 15, from: 'invoice' }, invoiceRequired: false })[1].includes("the Vendor's written request for payment"), true);
});

test('payment wording: recurring window for every basis, pro rata, last day, first and last window', () => {
  const rec = (r, agreement = {}) => {
    const { input } = normaliseInput(valid({ agreement: { commencementDate: '2026-12-01', ...agreement }, payment: { structure: 'recurring', recurring: { amount: '50000', frequency: 'monthly', timingType: 'window', fromDay: 1, toDay: 6, ...r }, gstTreatment: 'exclusive' } }));
    return timingSentences(input, ctx);
  };
  const base = 'The Company shall pay the monthly Fee to the Vendor on any day between the 1st day and the 6th day (both days inclusive) of each calendar month during the Term';
  assert.equal(rec({})[0], `${base}.`);
  assert.equal(rec({ basis: 'preceding' })[0], `${base}, in respect of the preceding calendar month.`);
  assert.equal(rec({ basis: 'same' })[0], `${base}, in respect of the same calendar month.`);
  assert.equal(rec({ basis: 'advance' })[0], `${base}, in advance for that calendar month.`);
  assert.equal(rec({})[1], 'The first payment window is December 2026 and the last payment window is November 2027.');
  assert.equal(rec({ basis: 'preceding' })[1], 'The first payment window is January 2027 and the last payment window is December 2027.');
  assert.match(rec({ toDay: null, toLast: true })[0], /between the 1st day and the last day \(both days inclusive\)/);
  assert.equal(rec({ proRata: true }).at(-1), 'For part of a month, the Fee is reduced pro rata by calendar days.');
  assert.match(rec({}).at(-1), /^No Fee is reduced or increased for part of a month/);
  assert.equal(rec({}, { termType: 'ongoing', durationMonths: null })[1], 'The first payment window is December 2026.');
});

test('payment wording: recurring by days, other frequencies, milestones', () => {
  const t = (pay) => { const { input } = normaliseInput(valid({ payment: { gstTreatment: 'exclusive', ...pay } })); return [feeSentence(input, ctx), ...timingSentences(input, ctx)]; };
  const q = t({ structure: 'recurring', recurring: { amount: '9000', frequency: 'quarterly', timingType: 'days', days: 10, from: 'invoice', basis: 'preceding' } });
  assert.match(q[0], /per quarter/);
  assert.equal(q[1], 'The Company shall pay each instalment of the Fee within 10 days of receiving a valid tax invoice from the Vendor, in respect of the preceding calendar month.');
  assert.match(t({ structure: 'recurring', recurring: { amount: '1', frequency: 'other', frequencyText: 'fortnight', timingType: 'days', days: 5 } })[0], /per fortnight/);
  assert.match(t({ structure: 'recurring', recurring: { amount: '1', frequency: 'monthly', timingType: 'days', days: 5, periods: 6, total: '60000' } })[0], /payable for 6 months in all\. The total contract value is ₹60,000\.00/);
  const m = t({ structure: 'milestone', milestones: [{ title: 'A', amount: '10' }], milestoneDays: 12 });
  assert.equal(m[1], "Each milestone Fee is payable within 12 days of the Company's written acceptance of that milestone under clause <acceptance>.");
});

test('payment terms: GST, tax deduction, bank transfer with no bank details, no interest or penalty unless entered', () => {
  const { input } = normaliseInput(valid());
  const all = paymentTerms(input, ctx).join('\n');
  assert.match(all, /exclusive of GST/);
  assert.match(all, /tax at source/);
  assert.match(all, /No bank details are recorded/);
  assert.doesNotMatch(all, /interest|penalt|late fee|liquidated/i);
  const extra = normaliseInput(valid({ payment: { additionalConditions: 'Payment follows a signed timesheet.', expensesReimbursable: true, expenseConditions: 'Travel only.' } })).input;
  const text = paymentTerms(extra, ctx).join('\n');
  assert.match(text, /Additional payment conditions: Payment follows a signed timesheet\./);
  assert.match(text, /Further conditions: Travel only\./);
});

test('free text can only add to the generated wording, never replace it', () => {
  const { input } = normaliseInput(valid({ payment: { additionalConditions: 'Pay in gold.' } }));
  assert.match(feeSentence(input, ctx), /^The total fee/);
  assert.equal(paymentTerms(input, ctx).at(-1), 'Additional payment conditions: Pay in gold.');
});

test('reference initials', () => {
  assert.equal(initialsOf('Acme Widgets Pvt Ltd'), 'AW');
  assert.equal(initialsOf('The Big Red Company Private Limited'), 'BRC');
  assert.equal(initialsOf('123 !!!'), '1');
  assert.equal(initialsOf('!!!'), 'XX');
});

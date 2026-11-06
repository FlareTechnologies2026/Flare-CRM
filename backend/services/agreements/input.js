// Turns the form values into the one normalised shape that is stored and rendered (money as integer paise, text
// cleaned), and checks the business rules. The preview and the final generation both use this, so they cannot
// disagree: the preview tolerates missing fields (they come back as `issues`), generation refuses while any issue remains.
const { isDateKey, todayKey } = require('../../utils/istDate');
const { cleanText, cleanLine } = require('./text');
const { supportsText } = require('./fonts');
const { termEndKey } = require('./format');

const LIMITS = {
  maxAmountPaise: 100 * 10000000 * 100, // ₹100 crore
  maxTermMonths: 120,
  maxRows: 40,
  maxMilestones: 40,
  scope: 8000,
  specialTerms: 4000
};

const VENDOR_TYPES = ['individual', 'proprietorship', 'partnership', 'llp', 'company', 'other'];
const ENGAGEMENT_TYPES = ['services', 'goods', 'both'];
const TERM_TYPES = ['fixed', 'ongoing'];
const RENEWAL_TYPES = ['none', 'written', 'auto'];
const PAYMENT_STRUCTURES = ['one-time', 'recurring', 'milestone'];
const FREQUENCIES = ['monthly', 'quarterly', 'other'];
const BASES = ['unspecified', 'preceding', 'same', 'advance'];
const GST_TREATMENTS = ['inclusive', 'exclusive', 'not_applicable'];

// The document format follows from the vendor type alone and is never taken from the client: an individual gets the
// shorter agreement, every other vendor type the full one.
const AGREEMENT_FORMATS = ['individual', 'enterprise'];
const formatOf = (input) => (input.vendor.type === 'individual' ? 'individual' : 'enterprise');

const RE = {
  pan: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  gstin: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  cin: /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/,
  llpin: /^[A-Z]{3}-[0-9]{4}$/,
  udyam: /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/,
  pin: /^[1-9][0-9]{5}$/,
  email: /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/,
  phone: /^\+?[\d\s\-()]+$/
};
// GST state codes in use: 01-38 plus 97 (other territory) and 99 (centre jurisdiction)
const validStateCode = (c) => (Number(c) >= 1 && Number(c) <= 38) || c === '97' || c === '99';

// The company details an agreement cannot be generated without (the notices email is optional).
const PROFILE_REQUIRED = ['legalName', 'cin', 'registeredOffice', 'founderName', 'founderDesignation', 'referencePrefix'];
const profileComplete = (profile) => !!profile && PROFILE_REQUIRED.every((k) => profile[k]);

const upper = (v) => cleanLine(v).toUpperCase().replace(/\s+/g, '');
const intOf = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN);
  return Number.isInteger(n) ? n : null;
};

// Rupees (number or '1,25,000.50') to integer paise; null when blank, NaN-free: bad values become `undefined` + a problem.
function toPaise(value, field, problems) {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) {
    problems.push({ field, message: 'Enter an amount in rupees with at most two decimals' });
    return null;
  }
  const [r, p = ''] = s.split('.');
  return Number(r) * 100 + Number((p + '00').slice(0, 2));
}

const bool = (v, dflt = false) => (v === undefined || v === null || v === '' ? dflt : v === true || v === 'true');
const oneOf = (v, list) => (list.includes(v) ? v : '');

function normaliseInput(raw) {
  const problems = [];
  const r = raw && typeof raw === 'object' ? raw : {};
  const v0 = r.vendor || {};
  const a0 = r.agreement || {};
  const s0 = r.scope || {};
  const p0 = r.payment || {};
  const ad = v0.address || {};
  const one = p0.oneTime || {};
  const rec = p0.recurring || {};

  const vendorType = oneOf(v0.type, VENDOR_TYPES);
  const individual = vendorType === 'individual';
  const gstRegistered = bool(v0.gstRegistered);
  const engagementType = oneOf(a0.engagementType, ENGAGEMENT_TYPES);
  const effectiveDate = cleanLine(a0.effectiveDate);

  const vendor = {
    name: cleanLine(v0.name),
    type: vendorType,
    address: { line1: cleanLine(ad.line1), line2: cleanLine(ad.line2), city: cleanLine(ad.city), state: cleanLine(ad.state), pin: cleanLine(ad.pin).replace(/\s/g, ''), country: cleanLine(ad.country) || 'India' },
    contactPerson: individual ? '' : cleanLine(v0.contactPerson),
    email: cleanLine(v0.email).toLowerCase(),
    phone: cleanLine(v0.phone),
    pan: upper(v0.pan),
    gstRegistered,
    gstin: gstRegistered ? upper(v0.gstin) : '',
    registrationNo: ['company', 'llp'].includes(vendorType) ? upper(v0.registrationNo) : '',
    // Fields that do not apply to an individual are dropped here, before validation and before anything is stored.
    // An individual signs for themselves: the signatory is the vendor's own name and there is no designation.
    msme: individual ? false : bool(v0.msme),
    udyam: !individual && bool(v0.msme) ? upper(v0.udyam) : '',
    signatoryName: individual ? cleanLine(v0.name) : cleanLine(v0.signatoryName),
    signatoryDesignation: individual ? '' : (cleanLine(v0.signatoryDesignation) || (vendorType === 'proprietorship' ? 'Proprietor' : ''))
  };

  const termType = oneOf(a0.termType, TERM_TYPES);
  const renewalType = oneOf(a0.renewalType, RENEWAL_TYPES) || 'none';
  const agreement = {
    title: cleanLine(a0.title) || (engagementType === 'goods' ? 'Vendor Supply Agreement' : engagementType === 'both' ? 'Vendor Services and Supply Agreement' : 'Vendor Services Agreement'),
    engagementType,
    effectiveDate,
    commencementDate: cleanLine(a0.commencementDate) || effectiveDate,
    termType,
    durationMonths: termType === 'fixed' ? intOf(a0.durationMonths) : null,
    endDate: termType === 'fixed' ? cleanLine(a0.endDate) : '',
    renewalType: termType === 'fixed' ? renewalType : 'none',
    renewalNoticeDays: termType === 'fixed' && renewalType === 'auto' ? intOf(a0.renewalNoticeDays) : null,
    placeOfExecution: cleanLine(a0.placeOfExecution),
    terminationNoticeDays: intOf(a0.terminationNoticeDays) ?? 30,
    subcontracting: individual ? false : bool(a0.subcontracting),
    personalData: bool(a0.personalData),
    nonSolicitation: bool(a0.nonSolicitation),
    witnesses: bool(a0.witnesses),
    stampPaper: bool(a0.stampPaper),
    liabilityCapType: !individual && a0.liabilityCapType === 'custom' ? 'custom' : 'default',
    liabilityCapPaise: !individual && a0.liabilityCapType === 'custom' ? toPaise(a0.liabilityCap, 'agreement.liabilityCap', problems) : null
  };

  const goods = ['goods', 'both'].includes(engagementType);
  const services = ['services', 'both'].includes(engagementType);
  const rows = (Array.isArray(s0.deliverables) ? s0.deliverables : []).slice(0, LIMITS.maxRows);
  const scope = {
    scope: cleanText(s0.scope),
    deliverables: services ? rows.map((d) => ({ description: cleanText(d && d.description), dueDate: cleanLine(d && d.dueDate) })).filter((d) => d.description || d.dueDate) : [],
    acceptanceDays: intOf(s0.acceptanceDays) ?? 7,
    deemedAcceptance: bool(s0.deemedAcceptance),
    serviceLocation: cleanLine(s0.serviceLocation),
    sla: cleanText(s0.sla),
    goodsItems: goods ? cleanText(s0.goodsItems) : '',
    goodsDelivery: goods ? cleanLine(s0.goodsDelivery) : '',
    specialTerms: cleanText(s0.specialTerms),
    dpCategories: agreement.personalData ? cleanText(s0.dpCategories) : '',
    dpPurpose: agreement.personalData ? cleanText(s0.dpPurpose) : '',
    dpDuration: agreement.personalData ? cleanText(s0.dpDuration) : '',
    dpSecurity: agreement.personalData ? cleanText(s0.dpSecurity) : ''
  };

  const structure = oneOf(p0.structure, PAYMENT_STRUCTURES);
  const timing = (src) => ({ type: oneOf(src.timingType, ['date', 'days', 'window']), date: cleanLine(src.date), days: intOf(src.days), from: oneOf(src.from, ['invoice', 'acceptance']) || 'invoice' });
  const payment = {
    structure,
    oneTime: structure === 'one-time' ? { amountPaise: toPaise(one.amount, 'payment.oneTime.amount', problems), ...timing(one) } : null,
    recurring: structure === 'recurring' ? {
      amountPaise: toPaise(rec.amount, 'payment.recurring.amount', problems),
      frequency: oneOf(rec.frequency, FREQUENCIES) || 'monthly',
      frequencyText: cleanLine(rec.frequencyText),
      basis: oneOf(rec.basis, BASES) || 'unspecified',
      ...timing(rec),
      fromDay: intOf(rec.fromDay),
      toDay: intOf(rec.toDay),
      toLast: bool(rec.toLast),
      periods: intOf(rec.periods),
      totalPaise: toPaise(rec.total, 'payment.recurring.total', problems),
      proRata: bool(rec.proRata)
    } : null,
    milestones: structure === 'milestone'
      ? (Array.isArray(p0.milestones) ? p0.milestones : []).slice(0, LIMITS.maxMilestones).map((m, i) => ({
        title: cleanLine(m && m.title), description: cleanText(m && m.description), dueDate: cleanLine(m && m.dueDate),
        amountPaise: toPaise(m && m.amount, `payment.milestones.${i}.amount`, problems)
      })).filter((m) => m.title || m.description || m.dueDate || m.amountPaise !== null)
      : [],
    milestoneDays: structure === 'milestone' ? (intOf(p0.milestoneDays) ?? 15) : null,
    gstTreatment: oneOf(p0.gstTreatment, GST_TREATMENTS) || (gstRegistered ? 'exclusive' : 'not_applicable'),
    invoiceRequired: bool(p0.invoiceRequired, gstRegistered),
    expensesReimbursable: bool(p0.expensesReimbursable),
    expenseConditions: bool(p0.expensesReimbursable) ? cleanText(p0.expenseConditions) : '',
    additionalConditions: cleanText(p0.additionalConditions)
  };

  return { input: { vendor, agreement, scope, payment }, problems };
}

const termEnd = (a) => {
  if (a.termType !== 'fixed' || !isDateKey(a.commencementDate)) return '';
  if (a.durationMonths) return termEndKey(a.commencementDate, a.durationMonths);
  return isDateKey(a.endDate) ? a.endDate : '';
};

// Latest day, counted from acceptance of the work, on which a payment could fall. Used by the micro/small enterprise guard.
function maxPaymentDaysFromAcceptance(input) {
  const acc = input.scope.acceptanceDays || 0;
  const p = input.payment;
  if (p.structure === 'milestone') return acc + (p.milestoneDays || 0);
  const t = p.structure === 'one-time' ? p.oneTime : p.recurring;
  if (!t) return null;
  if (t.type === 'days') return acc + (t.days || 0);
  if (t.type === 'window') return acc + (t.toLast ? 31 : (t.toDay || 0));
  return Infinity; // a fixed calendar date says nothing about when the work is accepted
}

function* eachString(value, path = '') {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value)) for (let i = 0; i < value.length; i += 1) yield* eachString(value[i], `${path}.${i}`);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) yield* eachString(v, path ? `${path}.${k}` : k);
}

// Returns { issues, warnings }. Messages never repeat what the user typed.
function checkInput(input, { profile, now = new Date() } = {}) {
  const issues = [];
  const warnings = [];
  const add = (field, message) => issues.push({ field, message });
  const { vendor: v, agreement: a, scope: s, payment: p } = input;
  const need = (value, field, label) => { if (value === '' || value === null || value === undefined) add(field, `${label} is required`); };

  // Company profile
  if (!profile) add('company', 'The company details have not been set up yet. A superadmin must enter and verify them first.');
  else if (!profileComplete(profile)) add('company', 'The company details are incomplete. A superadmin must complete them first.');
  else if (!profile.verified) add('company', 'The company details have not been verified yet. A superadmin must verify them first.');

  // Vendor
  need(v.name, 'vendor.name', 'Vendor name');
  need(v.type, 'vendor.type', 'Vendor type');
  need(v.address.line1, 'vendor.address.line1', 'Address line 1');
  need(v.address.city, 'vendor.address.city', 'City');
  need(v.address.state, 'vendor.address.state', 'State');
  if (!v.address.pin) add('vendor.address.pin', 'PIN code is required');
  else if (v.address.country.toLowerCase() === 'india' && !RE.pin.test(v.address.pin)) add('vendor.address.pin', 'PIN code must be 6 digits');
  if (v.type === 'individual' && v.address.country.toLowerCase() !== 'india') add('vendor.address.country', 'The address of an individual vendor must be in India');
  if (v.type && v.type !== 'individual') need(v.contactPerson, 'vendor.contactPerson', 'Contact person');
  if (!v.email) add('vendor.email', 'Email is required');
  else if (!RE.email.test(v.email)) add('vendor.email', 'Enter a valid email address');
  if (v.phone && !(RE.phone.test(v.phone) && v.phone.replace(/\D/g, '').length >= 7 && v.phone.replace(/\D/g, '').length <= 15)) add('vendor.phone', 'Phone must have 7 to 15 digits');
  if (!v.pan) add('vendor.pan', 'PAN is required');
  else if (!RE.pan.test(v.pan)) add('vendor.pan', 'PAN must look like ABCDE1234F');
  if (v.gstRegistered) {
    if (!v.gstin) add('vendor.gstin', 'GSTIN is required when the vendor is GST registered');
    else if (!RE.gstin.test(v.gstin) || !validStateCode(v.gstin.slice(0, 2))) add('vendor.gstin', 'Enter a valid 15-character GSTIN');
    else if (RE.pan.test(v.pan) && v.gstin.slice(2, 12) !== v.pan) add('vendor.gstin', 'The GSTIN does not contain the PAN entered above');
  }
  if (v.type === 'company') {
    if (!v.registrationNo) add('vendor.registrationNo', 'CIN is required for a company');
    else if (!RE.cin.test(v.registrationNo)) add('vendor.registrationNo', 'Enter a valid 21-character CIN');
  }
  if (v.type === 'llp') {
    if (!v.registrationNo) add('vendor.registrationNo', 'LLPIN is required for an LLP');
    else if (!RE.llpin.test(v.registrationNo)) add('vendor.registrationNo', 'LLPIN must look like AAA-1234');
  }
  if (v.msme) {
    if (!v.udyam) add('vendor.udyam', 'Udyam registration number is required');
    else if (!RE.udyam.test(v.udyam)) add('vendor.udyam', 'Udyam number must look like UDYAM-XX-00-0000000');
  }
  if (v.type !== 'individual') {
    need(v.signatoryName, 'vendor.signatoryName', 'Vendor signatory name');
    need(v.signatoryDesignation, 'vendor.signatoryDesignation', 'Vendor signatory designation');
  }

  // Agreement
  need(a.title, 'agreement.title', 'Agreement title');
  need(a.engagementType, 'agreement.engagementType', 'Engagement type');
  if (!a.effectiveDate) add('agreement.effectiveDate', 'Effective date is required');
  else if (!isDateKey(a.effectiveDate)) add('agreement.effectiveDate', 'Enter a valid effective date');
  else if (a.effectiveDate < todayKey(now)) warnings.push({ field: 'agreement.effectiveDate', message: 'The effective date is in the past' });
  if (a.commencementDate && !isDateKey(a.commencementDate)) add('agreement.commencementDate', 'Enter a valid commencement date');
  else if (isDateKey(a.commencementDate) && isDateKey(a.effectiveDate) && a.commencementDate < a.effectiveDate) add('agreement.commencementDate', 'Commencement cannot be before the effective date');
  // The Company side of the signature block prints this place, falling back to the letterhead location in the company details.
  if (!a.placeOfExecution && profile && !profile.letterheadLocation) add('agreement.placeOfExecution', 'Enter the place of signing. Or ask a superadmin to set the letterhead location in the company details');
  need(a.termType, 'agreement.termType', 'Term type');
  if (a.termType === 'fixed') {
    if (!a.durationMonths && !a.endDate) add('agreement.durationMonths', 'Enter a duration in months or an end date');
    if (a.durationMonths !== null && (a.durationMonths < 1 || a.durationMonths > LIMITS.maxTermMonths)) add('agreement.durationMonths', `Duration must be 1 to ${LIMITS.maxTermMonths} months`);
    if (a.endDate) {
      if (!isDateKey(a.endDate)) add('agreement.endDate', 'Enter a valid end date');
      else if (isDateKey(a.commencementDate) && a.endDate <= a.commencementDate) add('agreement.endDate', 'The end date must be after the start');
    }
    if (a.renewalType === 'auto' && !(a.renewalNoticeDays >= 1 && a.renewalNoticeDays <= 180)) add('agreement.renewalNoticeDays', 'Renewal notice must be 1 to 180 days');
  }
  if (!(a.terminationNoticeDays >= 1 && a.terminationNoticeDays <= 180)) add('agreement.terminationNoticeDays', 'Notice period must be 1 to 180 days');
  if (a.liabilityCapType === 'custom' && !(a.liabilityCapPaise > 0 && a.liabilityCapPaise <= LIMITS.maxAmountPaise)) add('agreement.liabilityCap', 'Enter the liability cap amount');

  // Scope
  need(s.scope, 'scope.scope', 'Scope of work');
  const services = ['services', 'both'].includes(a.engagementType);
  const goods = ['goods', 'both'].includes(a.engagementType);
  const end = termEnd(a);
  if (services) {
    if (s.deliverables.length === 0) add('scope.deliverables', 'Add at least one deliverable');
    s.deliverables.forEach((d, i) => {
      if (!d.description) add(`scope.deliverables.${i}.description`, 'Describe the deliverable');
      if (d.dueDate && !isDateKey(d.dueDate)) add(`scope.deliverables.${i}.dueDate`, 'Enter a valid due date');
      else if (d.dueDate && end && d.dueDate > end) add(`scope.deliverables.${i}.dueDate`, 'The due date is after the end of the term');
    });
  }
  if (goods) {
    need(s.goodsItems, 'scope.goodsItems', 'Goods details');
    need(s.goodsDelivery, 'scope.goodsDelivery', 'Delivery location');
  }
  if (!(s.acceptanceDays >= 1 && s.acceptanceDays <= 60)) add('scope.acceptanceDays', 'Acceptance period must be 1 to 60 days');
  if (a.personalData) {
    need(s.dpCategories, 'scope.dpCategories', 'Categories of personal data');
    need(s.dpPurpose, 'scope.dpPurpose', 'Purpose of processing');
    need(s.dpDuration, 'scope.dpDuration', 'Duration of processing');
    need(s.dpSecurity, 'scope.dpSecurity', 'Security measures');
  }

  // Payment
  const amountOk = (paise, field) => {
    if (paise === null || paise === undefined) add(field, 'Amount is required');
    else if (paise <= 0) add(field, 'Amount must be more than zero');
    else if (paise > LIMITS.maxAmountPaise) add(field, 'Amount is above the allowed maximum');
  };
  const daysOk = (d, field) => { if (!(d >= 1 && d <= 365)) add(field, 'Enter a number of days from 1 to 365'); };
  if (!p.structure) add('payment.structure', 'Choose how the vendor is paid');
  if (p.structure === 'one-time') {
    const t = p.oneTime;
    amountOk(t.amountPaise, 'payment.oneTime.amount');
    if (!['date', 'days'].includes(t.type)) add('payment.oneTime.timingType', 'Choose when payment is made');
    else if (t.type === 'date') { if (!isDateKey(t.date)) add('payment.oneTime.date', 'Enter a valid payment date'); } else daysOk(t.days, 'payment.oneTime.days');
  }
  if (p.structure === 'recurring') {
    const t = p.recurring;
    amountOk(t.amountPaise, 'payment.recurring.amount');
    if (t.frequency === 'other' && !t.frequencyText) add('payment.recurring.frequencyText', 'Describe the payment frequency');
    if (!['window', 'days'].includes(t.type)) add('payment.recurring.timingType', 'Choose when each payment is made');
    else if (t.type === 'window') {
      if (t.frequency !== 'monthly') add('payment.recurring.timingType', 'A day window can only be used for monthly payments');
      const okDay = (d) => d >= 1 && d <= 28;
      if (!okDay(t.fromDay)) add('payment.recurring.fromDay', 'The first day must be between 1 and 28');
      if (!t.toLast && !okDay(t.toDay)) add('payment.recurring.toDay', 'The last day must be between 1 and 28, or choose the last day of the month');
      if (okDay(t.fromDay) && !t.toLast && okDay(t.toDay) && t.fromDay > t.toDay) add('payment.recurring.toDay', 'The last day cannot be before the first day. A window cannot run across two months');
    } else daysOk(t.days, 'payment.recurring.days');
    if (t.periods !== null && !(t.periods >= 1 && t.periods <= 1200)) add('payment.recurring.periods', 'Number of payments must be 1 to 1200');
    if (t.totalPaise !== null && !(t.totalPaise > 0 && t.totalPaise <= LIMITS.maxAmountPaise)) add('payment.recurring.total', 'Enter a valid total contract value');
  }
  if (p.structure === 'milestone') {
    if (p.milestones.length === 0) add('payment.milestones', 'Add at least one milestone');
    let total = 0;
    p.milestones.forEach((m, i) => {
      if (!m.title) add(`payment.milestones.${i}.title`, 'Give the milestone a title');
      amountOk(m.amountPaise, `payment.milestones.${i}.amount`);
      total += m.amountPaise || 0;
      if (m.dueDate && !isDateKey(m.dueDate)) add(`payment.milestones.${i}.dueDate`, 'Enter a valid due date');
      else if (m.dueDate && end && m.dueDate > end) add(`payment.milestones.${i}.dueDate`, 'The due date is after the end of the term');
    });
    if (total > LIMITS.maxAmountPaise) add('payment.milestones', 'The milestone total is above the allowed maximum');
    daysOk(p.milestoneDays, 'payment.milestoneDays');
  }
  if (!p.gstTreatment) add('payment.gstTreatment', 'Choose the GST treatment');
  else if (p.gstTreatment !== 'not_applicable' && !v.gstRegistered) add('payment.gstTreatment', 'GST can only be included or added when the vendor is GST registered');

  // Micro and small enterprise guard: payment no later than 45 days after acceptance (to be confirmed by counsel).
  if (v.msme && p.structure && issues.every((i) => !i.field.startsWith('payment.') && i.field !== 'scope.acceptanceDays')) {
    const max = maxPaymentDaysFromAcceptance(input);
    if (max === Infinity) add('payment', 'For a micro or small enterprise, set payment as a number of days after acceptance, so the 45-day limit can be checked');
    else if (max !== null && max > 45) add('payment', 'For a micro or small enterprise, payment must fall within 45 days of acceptance, including the acceptance period');
  }

  // Characters the PDF font cannot print (for example Devanagari) are refused instead of printing boxes.
  for (const [path, text] of eachString(input)) {
    if (text && !supportsText(text)) add(path, 'Contains characters that cannot be printed in the PDF. Use Latin letters, digits and common punctuation');
  }
  return { issues, warnings };
}

module.exports = { AGREEMENT_FORMATS, formatOf, profileComplete, normaliseInput, checkInput, termEnd, maxPaymentDaysFromAcceptance, LIMITS, VENDOR_TYPES, ENGAGEMENT_TYPES, TERM_TYPES, RENEWAL_TYPES, PAYMENT_STRUCTURES, FREQUENCIES, BASES, GST_TREATMENTS };

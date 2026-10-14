// Minimal RFC4180-style CSV parser + Zoho-lead → Flare-lead row mapper.
// Hand-rolled on purpose: the export contains quoted fields with embedded
// commas (e.g. "B Look, Marketmen"), so a naive split(',') is not safe.

export function parseCsv(text) {
  const rows = [];
  let field = '';
  let record = [];
  let inQuotes = false;
  let i = 0;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; } // escaped quote
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ',') { record.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { record.push(field); rows.push(record); record = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field.length > 0 || record.length > 0) { record.push(field); rows.push(record); }
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows
    .slice(1)
    .filter((r) => r.some((v) => v.trim() !== '')) // drop blank lines
    .map((r) => {
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = (r[idx] ?? '').trim(); });
      return obj;
    });
}

const SOURCE_MAP = {
  linkedin: 'linkedin',
  'cold email outreach': 'cold_call',
  'sales email alias': 'other',
};

function slugify(name) {
  const s = (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return s || 'lead';
}

// Maps one parsed CSV row (object keyed by header) to a leadAPI.create payload.
// `index` is the 0-based row index; used to make placeholder emails unique.
// Returns { payload, flags, rawName }.
export function mapLeadRow(row, index) {
  const flags = { placeholderEmail: false, placeholderLastName: false, placeholderCompany: false };

  const rawName = (row['Lead Name'] || '').trim();
  const tokens = rawName.split(/\s+/).filter(Boolean);
  const firstName = tokens[0] || 'Unknown';
  let lastName = tokens.slice(1).join(' ');
  if (!lastName) { lastName = '\u2014'; flags.placeholderLastName = true; }

  let company = (row['Company'] || '').trim();
  if (!company) { company = '\u2014'; flags.placeholderCompany = true; }

  let email = (row['Email'] || '').trim().toLowerCase();
  if (!email) {
    email = `noemail.${slugify(rawName)}.${index + 1}@placeholder.example.com`;
    flags.placeholderEmail = true;
  }

  const rawSource = (row['Lead Source'] || '').trim();
  const source = SOURCE_MAP[rawSource.toLowerCase()] || 'other';

  const tags = ['imported'];
  if (flags.placeholderEmail) tags.push('placeholder-email');
  if (flags.placeholderLastName) tags.push('placeholder-name');
  if (flags.placeholderCompany) tags.push('placeholder-company');

  const payload = {
    firstName,
    lastName,
    email,
    phone: (row['Phone'] || '').trim(),
    company,
    source,
    priority: 'medium',
    tags,
  };
  if (rawSource) payload.sourceDetails = rawSource;
  const owner = (row['Lead Owner'] || '').trim();
  if (owner) payload.notes = `Imported from CSV. Original Lead Owner: ${owner}.`;

  return { payload, flags, rawName };
}

// ---------------------------------------------------------------------------------------------
// Investors. Unlike leads there is no fixed export format, so headers are matched loosely
// (case, spaces and punctuation ignored, a few common aliases). Unlike leads, a row without a usable email is
// SKIPPED rather than given a placeholder: an investor's email is the address broadcasts are sent to.
// ---------------------------------------------------------------------------------------------
const normHeader = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const INVESTOR_ALIASES = {
  name: ['name', 'investorname', 'fullname', 'contactname', 'contact'],
  firstName: ['firstname', 'first'],
  lastName: ['lastname', 'surname', 'last'],
  company: ['company', 'companyname', 'firm', 'fund', 'organisation', 'organization'],
  email: ['email', 'emailaddress', 'emailid'],
  phone: ['phone', 'phonenumber', 'mobile', 'telephone'],
  jobTitle: ['jobtitle', 'title', 'designation', 'position'],
  website: ['website', 'url', 'site'],
  investorType: ['investortype', 'type'],
  status: ['status'],
  investmentFocus: ['investmentfocus', 'focus', 'sectors', 'sector'],
  ticketMin: ['ticketmin', 'minticket', 'minimumticket', 'ticketsizemin'],
  ticketMax: ['ticketmax', 'maxticket', 'maximumticket', 'ticketsizemax'],
  source: ['source', 'leadsource'],
  notes: ['notes', 'note', 'comments', 'remarks'],
};

const INVESTOR_STATUS_KEYS = ['prospect', 'contacted', 'interested', 'committed', 'passed'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function investorType(raw) {
  const t = normHeader(raw);
  if (t.includes('angel')) return 'angel';
  if (t.includes('venture') || t === 'vc') return 'venture_capital';
  if (t.includes('privateequity') || t === 'pe') return 'private_equity';
  if (t.includes('family')) return 'family_office';
  if (t.includes('corporate') || t === 'cvc') return 'corporate';
  return 'other';
}

const money = (raw) => {
  const n = parseFloat(String(raw || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : undefined;
};

// Maps one parsed CSV row to an investorAPI.create payload.
// Returns { payload, errors, flags, rawName }; a row with any `errors` is skipped, not imported.
export function mapInvestorRow(row) {
  const byKey = {};
  Object.entries(row).forEach(([h, v]) => { byKey[normHeader(h)] = String(v ?? '').trim(); });
  const get = (field) => {
    for (const alias of INVESTOR_ALIASES[field]) if (byKey[alias]) return byKey[alias];
    return '';
  };

  const errors = [];
  const flags = { placeholderName: false };

  let firstName = get('firstName');
  let lastName = get('lastName');
  const fullName = get('name');
  if (!firstName && fullName) {
    const tokens = fullName.split(/\s+/).filter(Boolean);
    firstName = tokens[0] || '';
    lastName = lastName || tokens.slice(1).join(' ');
  }
  const company = get('company');
  const isCompany = !firstName && Boolean(company); // just a firm, no person

  if (!firstName && !company) errors.push('No name or company');
  if (firstName && !lastName) { lastName = '\u2014'; flags.placeholderName = true; }

  const email = get('email').toLowerCase();
  if (!email) errors.push('Missing email');
  else if (!EMAIL_RE.test(email)) errors.push('Invalid email');

  const status = normHeader(get('status'));
  const min = money(get('ticketMin'));
  const max = money(get('ticketMax'));
  if (min !== undefined && max !== undefined && min > max) errors.push('Minimum ticket exceeds maximum');

  const payload = {
    entityType: isCompany ? 'company' : 'individual',
    email,
    investorType: investorType(get('investorType')),
    status: INVESTOR_STATUS_KEYS.includes(status) ? status : 'prospect',
    tags: ['imported'],
  };
  if (isCompany) payload.company = company;
  else {
    payload.firstName = firstName;
    payload.lastName = lastName;
    if (company) payload.company = company;
    if (get('jobTitle')) payload.jobTitle = get('jobTitle');
  }
  if (get('phone')) payload.phone = get('phone');
  if (get('website')) payload.website = get('website');
  if (get('investmentFocus')) payload.investmentFocus = get('investmentFocus').slice(0, 200);
  if (get('source')) payload.source = get('source').slice(0, 100);
  if (get('notes')) payload.notes = get('notes').slice(0, 5000);
  if (min !== undefined || max !== undefined) payload.ticketSize = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), currency: 'USD' };

  const rawName = [firstName, firstName ? lastName : '', company && !firstName ? company : ''].join(' ').replace(/\u2014/g, '').trim() || email;
  return { payload, errors, flags, rawName };
}

// A downloadable example of the columns the importer understands
export const INVESTOR_CSV_TEMPLATE = [
  'Name,Company,Email,Phone,Job Title,Website,Investor Type,Status,Investment Focus,Ticket Min,Ticket Max,Source,Notes',
  'Asha Rao,Seed Fund One,asha@seedfund-example.com,+91 98765 43210,Partner,https://seedfund-example.com,Venture capital,Contacted,B2B SaaS,50000,250000,Referral,Met at a demo day',
  ',Family Capital Partners,office@familycapital-example.com,,,,Family office,Prospect,Consumer brands,,,,',
].join('\n');

// ---------------------------------------------------------------------------------------------
// Clients. Headers are matched loosely (case, spaces and punctuation ignored, a few common aliases),
// the same way the investor importer does it. Reuses parseCsv, normHeader, money and EMAIL_RE above.
// A client is a COMPANY: the person on the row becomes its first contact, but only when that contact is
// complete (first name, last name, valid email), because the API rejects incomplete contacts.
// ---------------------------------------------------------------------------------------------
const CLIENT_ALIASES = {
  companyName: ['companyname', 'company', 'clientname', 'client', 'organisation', 'organization'],
  displayName: ['displayname', 'shortname'],
  industry: ['industry', 'sector'],
  website: ['website', 'url', 'site'],
  companySize: ['companysize', 'size', 'employees'],
  contactFirstName: ['contactfirstname', 'firstname', 'first'],
  contactLastName: ['contactlastname', 'lastname', 'surname', 'last'],
  contactName: ['contactname', 'contactperson', 'contact'],
  contactEmail: ['contactemail', 'email', 'emailaddress'],
  contactPhone: ['contactphone', 'phone', 'phonenumber', 'mobile'],
  contactJobTitle: ['contactjobtitle', 'jobtitle', 'title', 'designation'],
  tier: ['tier', 'plan'],
  monthlyRetainer: ['monthlyretainer', 'retainer'],
  allocatedBudget: ['allocatedbudget', 'budget'],
  paymentTerms: ['paymenttermsdays', 'paymentterms', 'paymentdays'],
  taxId: ['taxid', 'gstin', 'gst', 'vat'],
  street: ['street', 'address', 'addressline1'],
  city: ['city', 'town'],
  state: ['state', 'province', 'region'],
  country: ['country'],
  zipCode: ['zipcode', 'zip', 'postalcode', 'pincode', 'postcode'],
  notes: ['notes', 'note', 'comments', 'remarks'],
  tags: ['tags', 'tag', 'labels'],
};
const CLIENT_SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'];
const CLIENT_TIERS = ['standard', 'premium', 'enterprise'];

// Maps one parsed CSV row to a clientAPI.create payload.
// `existing` = Set of lower-cased company names already in the CRM, plus names already seen earlier in this file.
// Returns { payload, errors, warnings, rawName }. A row with any `errors` is skipped, not imported.
export function mapClientRow(row, existing = new Set()) {
  const byKey = {};
  Object.entries(row).forEach(([h, v]) => { byKey[normHeader(h)] = String(v ?? '').trim(); });
  const get = (field) => {
    for (const alias of CLIENT_ALIASES[field]) if (byKey[alias]) return byKey[alias];
    return '';
  };
  const errors = [];
  const warnings = [];

  const companyName = get('companyName').replace(/\s+/g, ' ');
  if (!companyName) errors.push('Missing company name');
  else if (existing.has(companyName.toLowerCase())) errors.push('Already exists (or repeated in this file)');
  else existing.add(companyName.toLowerCase());

  // Contact: only created when complete
  let first = get('contactFirstName');
  let last = get('contactLastName');
  const full = get('contactName');
  if (!first && full) {
    const t = full.split(/\s+/).filter(Boolean);
    first = t[0] || '';
    last = last || t.slice(1).join(' ');
  }
  const email = get('contactEmail').toLowerCase();
  const phone = get('contactPhone').replace(/\s+/g, ' ');
  const jobTitle = get('contactJobTitle');
  const emailOk = EMAIL_RE.test(email);
  const contactComplete = Boolean(first && last && emailOk);
  const anyContactInfo = Boolean(first || last || email || phone);
  if (email && !emailOk) warnings.push('Contact email is not valid, contact not created');
  else if (anyContactInfo && !contactComplete) warnings.push('Contact incomplete (needs first name, last name and email), saved in notes instead');

  const size = get('companySize');
  const tier = get('tier').toLowerCase();
  const retainer = money(get('monthlyRetainer'));
  const budget = money(get('allocatedBudget'));
  const terms = money(get('paymentTerms'));
  if (size && !CLIENT_SIZES.includes(size)) warnings.push(`Company size "${size}" ignored (use ${CLIENT_SIZES.join(', ')})`);
  if (tier && !CLIENT_TIERS.includes(tier)) warnings.push(`Tier "${tier}" ignored (use ${CLIENT_TIERS.join(', ')})`);

  const noteParts = [get('notes')];
  if (anyContactInfo && !contactComplete) {
    noteParts.push(`Contact (not created, incomplete): ${[[first, last].filter(Boolean).join(' '), email, phone].filter(Boolean).join(', ')}`);
  }

  const payload = { companyName, tags: ['imported', ...get('tags').split(/[;|]/).map((t) => t.trim()).filter(Boolean)] };
  if (get('displayName')) payload.displayName = get('displayName');
  if (get('industry')) payload.industry = get('industry');
  if (get('website')) payload.website = get('website');
  if (CLIENT_SIZES.includes(size)) payload.companySize = size;
  if (CLIENT_TIERS.includes(tier)) payload.tier = tier;
  if (retainer !== undefined) payload.monthlyRetainer = retainer;
  if (budget !== undefined) payload.allocatedBudget = budget;
  if (terms !== undefined) payload.paymentTerms = Math.round(terms);
  if (get('taxId')) payload.taxId = get('taxId');
  const address = { street: get('street'), city: get('city'), state: get('state'), country: get('country'), zipCode: get('zipCode') };
  if (Object.values(address).some(Boolean)) payload.address = address;
  const notes = noteParts.filter(Boolean).join('\n').slice(0, 5000);
  if (notes) payload.notes = notes;
  if (contactComplete) {
    payload.contacts = [{ firstName: first, lastName: last, email, isPrimary: true, ...(phone ? { phone } : {}), ...(jobTitle ? { jobTitle } : {}) }];
  }
  return { payload, errors, warnings, rawName: companyName };
}

// A downloadable example of the columns the importer understands
export const CLIENT_CSV_TEMPLATE = [
  'Company Name,Display Name,Industry,Website,Company Size,Contact First Name,Contact Last Name,Contact Email,Contact Phone,Contact Job Title,Tier,Monthly Retainer,Allocated Budget,Payment Terms (Days),Tax ID,Street,City,State,Country,Zip Code,Notes,Tags',
  'Acme Foods Pvt Ltd,Acme Foods,Food,https://acmefoods-example.com,11-50,Asha,Rao,asha@acmefoods-example.com,+91 98765 43210,Founder,standard,50000,,30,,12 MG Road,Bengaluru,Karnataka,India,560001,Referred by an existing client,food;retainer',
].join('\n');


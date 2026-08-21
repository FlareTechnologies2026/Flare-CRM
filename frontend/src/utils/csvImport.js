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

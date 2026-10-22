// What counts as a placeholder email (a fake address typed or generated only to satisfy a required field).
// One list, here, so it is easy to extend. isPlaceholderEmail() and placeholderEmailFilter() must agree;
// tests/leads.foundations.test.js checks them against a shared fixture list.
const PLACEHOLDER_TAG = 'placeholder-email';
const EXACT_DOMAINS = ['placeholder.example.com', 'example.com', 'example.org', 'example.net', 'test.com'];
const SUBDOMAIN_SUFFIXES = ['example.com', 'example.org', 'example.net'];
const EXACT_LOCALS = ['noemail', 'no-email', 'nomail', 'none', 'na', 'test', 'dummy'];
const LOCAL_PREFIXES = ['noemail.', 'noemail-'];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isPlaceholderEmail(email, tags = []) {
  if (Array.isArray(tags) && tags.includes(PLACEHOLDER_TAG)) return true;
  if (typeof email !== 'string') return false;
  const value = email.trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at < 1) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (EXACT_DOMAINS.includes(domain)) return true;
  if (SUBDOMAIN_SUFFIXES.some((s) => domain.endsWith(`.${s}`))) return true;
  if (EXACT_LOCALS.includes(local)) return true;
  return LOCAL_PREFIXES.some((p) => local.startsWith(p));
}

// Mongo filter matching the same leads (emails are stored lowercase).
function placeholderEmailFilter() {
  const exact = EXACT_DOMAINS.map(escapeRe).join('|');
  const suffixes = SUBDOMAIN_SUFFIXES.map(escapeRe).join('|');
  const locals = [`(${EXACT_LOCALS.map(escapeRe).join('|')})@`, ...LOCAL_PREFIXES.map(escapeRe)];
  return {
    $or: [
      { tags: PLACEHOLDER_TAG },
      { email: { $regex: `@(${exact})$`, $options: 'i' } },
      { email: { $regex: `@.+\\.(${suffixes})$`, $options: 'i' } },
      { email: { $regex: `^(${locals.join('|')})`, $options: 'i' } }
    ]
  };
}

// Negation, for audiences that must exclude placeholders.
const realEmailFilter = () => ({ $nor: placeholderEmailFilter().$or });

module.exports = { PLACEHOLDER_TAG, isPlaceholderEmail, placeholderEmailFilter, realEmailFilter };

// Normalised keys used to spot possible duplicate leads. Stored on the lead and refreshed on every save.

// Digits only. A leading 91 is dropped when it leaves a 12-digit number (+91 followed by 10 digits), a leading 0 when
// the number has 11 digits. Fewer than 7 digits is not a usable key.
function phoneKey(phone) {
  if (typeof phone !== 'string') return undefined;
  let digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.length >= 7 ? digits : undefined;
}

// 'linkedin.com' plus the lowercased path, without a trailing slash, query or hash. Country subdomains (in., uk.) and www. are dropped.
function linkedinKey(url) {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const value = url.trim();
  try {
    const parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return undefined;
    const path = parsed.pathname.toLowerCase().replace(/\/+$/, '');
    return path ? `linkedin.com${path}` : undefined;
  } catch (e) {
    return undefined;
  }
}

module.exports = { phoneKey, linkedinKey };

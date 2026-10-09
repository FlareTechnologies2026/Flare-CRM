const sanitizeHtml = require('sanitize-html');

const NAVY = '#0a1f3f';
const GOLD = '#edbc5c';
const OFFWHITE = '#f5f5f5';
const BORDER = '#e2e5ea';
const FONT_STACK = 'Helvetica,Arial,sans-serif';

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Everything the editor can produce. Anything else (scripts, styles, iframes, event handlers...) is dropped.
function sanitizeBroadcastHtml(html) {
  return sanitizeHtml(String(html || ''), {
    allowedTags: ['p', 'br', 'strong', 'em', 'u', 'a', 'ul', 'ol', 'li', 'h2', 'h3', 'blockquote', 'hr'],
    allowedAttributes: { a: ['href'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      b: 'strong',
      i: 'em',
      div: 'p',
      h1: 'h2',
      h4: 'h3',
      h5: 'h3',
      h6: 'h3'
    }
  }).trim();
}

// Visible text of an HTML fragment — used for "is the body empty?" validation and the plain-text part.
function htmlToText(html) {
  const withBreaks = String(html || '')
    .replace(/<\/(p|h2|h3|blockquote|ul|ol)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li>/gi, '- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n---\n')
    .replace(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, (_m, href, label) => `${label.replace(/<[^>]+>/g, '')} (${href})`);
  return withBreaks
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// The only personalisation supported: the lead's first name. `{{first_name}}`, any spacing/case.
const FIRST_NAME_TOKEN = /\{\{\s*first_name\s*\}\}/gi;

const nameOrFallback = (firstName) => (firstName && firstName.trim()) || 'there';
const mergeText = (text, firstName) => text.replace(FIRST_NAME_TOKEN, () => nameOrFallback(firstName));
const mergeHtml = (html, firstName) => html.replace(FIRST_NAME_TOKEN, () => escapeHtml(nameOrFallback(firstName)));

// Inline styles are applied after sanitising, when the tags are known to be attribute-free.
function styleContent(html) {
  return html
    .replace(/<p>/g, `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#333333;">`)
    .replace(/<h2>/g, `<h2 style="margin:24px 0 12px;font-size:22px;line-height:1.25;font-weight:700;color:${NAVY};">`)
    .replace(/<h3>/g, `<h3 style="margin:20px 0 10px;font-size:18px;line-height:1.25;font-weight:700;color:${NAVY};">`)
    .replace(/<(ul|ol)>/g, `<$1 style="margin:0 0 16px;padding-left:22px;font-size:16px;line-height:1.6;color:#333333;">`)
    .replace(/<li>/g, '<li style="margin:0 0 6px;">')
    .replace(/<blockquote>/g, `<blockquote style="margin:0 0 16px;padding:4px 0 4px 16px;border-left:4px solid ${GOLD};color:#555555;">`)
    .replace(/<hr\s*\/?>/g, `<hr style="border:none;border-top:1px solid ${BORDER};margin:24px 0;" />`)
    .replace(/<a href=/g, `<a style="color:${NAVY};text-decoration:underline;" href=`);
}

// Final HTML for one recipient: brand shell + hidden preheader + merged, styled body.
function renderBroadcastHtml({ content, preview, firstName, logoUrl, keepTokens }) {
  const body = styleContent(keepTokens ? content : mergeHtml(content, firstName));
  const preheader = escapeHtml(keepTokens ? preview : mergeText(preview, firstName));
  const logo = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="Flare Technologies" height="40" style="display:block;height:40px;width:auto;border:0;margin:0 auto;" />`
    : `<h1 style="margin:0;font-size:22px;color:${GOLD};">Flare Technologies</h1>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${OFFWHITE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${OFFWHITE};"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#FFFFFF;border:1px solid ${BORDER};border-radius:12px;overflow:hidden;">
<tr><td align="center" style="background:${NAVY};padding:20px;font-family:${FONT_STACK};">${logo}</td></tr>
<tr><td style="padding:32px;font-family:${FONT_STACK};color:#333333;">
${body}
</td></tr></table>
</td></tr></table>
</body></html>`;
}

const renderBroadcastText = ({ content, firstName }) => mergeText(htmlToText(content), firstName);

const isValidEmail = (email) =>
  email.length <= 254 && /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+$/.test(email);

module.exports = {
  escapeHtml,
  sanitizeBroadcastHtml,
  htmlToText,
  mergeText,
  mergeHtml,
  renderBroadcastHtml,
  renderBroadcastText,
  isValidEmail
};

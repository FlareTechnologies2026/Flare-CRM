// Deny-by-default list of the exact method + path pairs the MCP door will pass to the existing routers.
// Anything not listed here is refused with 403, whatever the person's own permissions are.
// There is deliberately no DELETE rule anywhere. Paths are relative to /api/mcp/v1.
//
// Scopes (a credential holds a subset): core, investors, agreements, files, exports.
// ('exports' covers the reports pages and CSV export.)
const SCOPES = ['core', 'investors', 'agreements', 'files', 'exports'];

const r = (method, pattern, scope = 'core') => ({ method, pattern, scope });

const RULES = [
  // ---- core: leads (writes stay owner-only inside the controller)
  r('GET', '/leads'), r('POST', '/leads'), r('GET', '/leads/stats'), r('GET', '/leads/flag-counts'),
  r('GET', '/leads/:id'), r('PUT', '/leads/:id'), r('PUT', '/leads/:id/stage'),
  r('GET', '/leads/:id/email-activity'),
  r('POST', '/leads/:id/activities'), r('PUT', '/leads/:id/activities/:id'),
  r('POST', '/leads/:id/duplicates/dismiss'), r('PUT', '/leads/:id/follow-up'),
  r('POST', '/leads/:id/documentation'), r('PUT', '/leads/:id/documentation/:id'),
  r('POST', '/leads/:id/convert'),

  // ---- core: clients (credential folders and passwords are never reachable)
  r('GET', '/clients'), r('POST', '/clients'), r('GET', '/clients/stats'),
  r('GET', '/clients/:id'), r('PUT', '/clients/:id'), r('GET', '/clients/:id/budget-summary'),
  r('POST', '/clients/:id/contacts'), r('PUT', '/clients/:id/contacts/:id'),
  r('POST', '/clients/:id/documentation'), r('PUT', '/clients/:id/documentation/:id'),
  r('POST', '/clients/:id/communications'),
  r('POST', '/clients/:id/contracts'), r('PUT', '/clients/:id/contracts/:id'),
  r('POST', '/clients/:id/subscriptions'),

  // ---- core: boards, lists, cards (no delete, no membership changes)
  r('GET', '/boards'), r('POST', '/boards'), r('GET', '/boards/:id'), r('PUT', '/boards/:id'),
  r('POST', '/boards/:id/archive'), r('POST', '/boards/:id/restore'),
  r('GET', '/boards/:id/archived'), r('GET', '/boards/:id/activity'),
  r('POST', '/boards/:id/labels'), r('PUT', '/boards/:id/labels/:id'),
  r('POST', '/boards/:id/lists'),
  r('PUT', '/lists/:id'), r('POST', '/lists/:id/move'), r('POST', '/lists/:id/archive'),
  r('POST', '/lists/:id/restore'), r('POST', '/lists/:id/cards'),
  r('GET', '/cards/:id'), r('PUT', '/cards/:id'), r('POST', '/cards/:id/move'),
  r('POST', '/cards/:id/complete'), r('POST', '/cards/:id/reopen'),
  r('POST', '/cards/:id/archive'), r('POST', '/cards/:id/restore'),
  r('POST', '/cards/:id/checklists'), r('PUT', '/cards/:id/checklists/:id'),
  r('POST', '/cards/:id/checklists/:id/items'), r('PUT', '/cards/:id/checklists/:id/items/:id'),
  r('POST', '/cards/:id/links'), r('PUT', '/cards/:id/links/:id'),
  r('GET', '/cards/:id/comments'), r('POST', '/cards/:id/comments'), r('PUT', '/cards/:id/comments/:id'),

  // ---- core: dashboard and the service catalogue
  r('GET', '/dashboard'), r('GET', '/dashboard/revenue'), r('GET', '/dashboard/pipeline'),
  r('GET', '/dashboard/activities'), r('GET', '/dashboard/my-work'),
  r('GET', '/services/active'),

  // ---- investors (no activities route: it has no input validation)
  r('GET', '/investors', 'investors'), r('POST', '/investors', 'investors'),
  r('GET', '/investors/:id', 'investors'), r('PUT', '/investors/:id', 'investors'),
  r('GET', '/investors/:id/email-activity', 'investors'),

  // ---- agreements (no void, no PDF download, no company-profile edit)
  r('GET', '/agreements/config', 'agreements'), r('GET', '/agreements/company-profile', 'agreements'),
  r('POST', '/agreements/preview', 'agreements'),
  r('GET', '/agreements', 'agreements'), r('POST', '/agreements', 'agreements'),
  r('GET', '/agreements/:id', 'agreements'),

  // ---- files: PDF uploads onto a lead (downloads are not offered in v1)
  r('POST', '/leads/:id/documentation/file', 'files'), r('POST', '/leads/:id/proposal/file', 'files'),

  // ---- exports: report pages and CSV export (leads, clients, cards, boards only)
  r('GET', '/reports/kpi/review', 'exports'), r('GET', '/reports/kpi/trends', 'exports'),
  r('GET', '/reports/kpi/completeness', 'exports'), r('GET', '/reports/delivery', 'exports'),
  r('GET', '/reports/lead-metrics', 'exports'), r('GET', '/reports/leads', 'exports'),
  r('GET', '/reports/sales-pipeline', 'exports'), r('GET', '/reports/revenue-by-service', 'exports'),
  r('GET', '/reports/client-acquisition', 'exports'),
  r('GET', '/reports/export/:type', 'exports')
];

const EXPORT_TYPES = ['leads', 'clients', 'cards', 'boards'];

function compile(rule) {
  const src = rule.pattern
    .split('/')
    .map((seg) => (seg === ':id' ? '[a-fA-F0-9]{24}' : seg === ':type' ? '[a-z]{3,10}' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return { ...rule, re: new RegExp(`^${src}/?$`, 'i') };
}
const COMPILED = RULES.map(compile);

// -> { allowed, scope?, reason? }. HEAD is treated as GET. Anything unmatched is denied.
function match(method, path) {
  const m = String(method || '').toUpperCase() === 'HEAD' ? 'GET' : String(method || '').toUpperCase();
  if (m === 'DELETE') return { allowed: false, reason: 'delete_never_allowed' };
  const p = String(path || '');
  for (const rule of COMPILED) {
    if (rule.method === m && rule.re.test(p)) {
      if (rule.pattern === '/reports/export/:type') {
        const type = p.replace(/\/+$/, '').split('/').pop().toLowerCase();
        if (!EXPORT_TYPES.includes(type)) return { allowed: false, reason: 'export_type_not_allowed' };
      }
      return { allowed: true, scope: rule.scope, pattern: rule.pattern };
    }
  }
  return { allowed: false, reason: 'not_in_allowlist' };
}

module.exports = { SCOPES, RULES, EXPORT_TYPES, match };

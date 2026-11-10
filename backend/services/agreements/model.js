// buildDocumentModel(): a pure function from (normalised input, company profile, reference) to the ordered blocks that
// the renderer draws. It resolves optional clauses, numbering, payment wording, amounts in words and dates. The result
// is plain JSON. Nothing of it is stored: an agreement is rebuilt from its record (input, company details, template
// version) whenever it is viewed or downloaded.
const templates = require('./templates');
const { DocBuilder } = require('./numbering');
const { formatOf } = require('./input');

// The company details a snapshot keeps and the header/footer read.
const COMPANY_FIELDS = ['legalName', 'brandName', 'cin', 'registeredOffice', 'letterheadLocation', 'website', 'founderName', 'founderDesignation', 'noticesEmail'];

function companySnapshot(profile) {
  const out = {};
  const src = profile && typeof profile.toObject === 'function' ? profile.toObject() : (profile || {});
  for (const f of COMPANY_FIELDS) out[f] = src[f] || '';
  return out;
}

function buildDocumentModel({ input, company, reference, templateVersion }) {
  const template = templateVersion ? templates.get(templateVersion) : templates.latest();
  if (!template) throw new Error('Unknown template version');
  const B = new DocBuilder();
  const format = formatOf(input);
  template.build(B, { input, company, reference, format });
  const { blocks, placeholders } = B.finish();
  return {
    templateVersion: template.version,
    format,
    // the short individual agreement is set slightly tighter (template v2 only; v1 never is)
    compact: template.version !== 'v1' && format === 'individual',
    placeholders,
    meta: {
      title: input.agreement.title,
      reference,
      legalName: company.legalName,
      brandName: company.brandName,
      website: company.website,
      letterheadLocation: company.letterheadLocation
    },
    blocks
  };
}

module.exports = { buildDocumentModel, companySnapshot, COMPANY_FIELDS };

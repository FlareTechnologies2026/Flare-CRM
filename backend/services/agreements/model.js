// buildDocumentModel(): a pure function from (normalised input, company profile, reference) to the ordered blocks that
// the renderer draws. It resolves optional clauses, numbering, payment wording, amounts in words and dates. The result
// is plain JSON, stored on the record as `document`, so the printed agreement can always be reproduced.
const templates = require('./templates');
const { DocBuilder } = require('./numbering');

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
  template.build(B, { input, company, reference });
  const { blocks, placeholders } = B.finish();
  return {
    templateVersion: template.version,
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

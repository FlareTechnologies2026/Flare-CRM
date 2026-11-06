// Released template versions. New agreements use LATEST; old agreements never re-render from template text (they use
// the `document` snapshot stored on their record). manifest.json holds the SHA-256 of every released source file; a test
// fails when a released file changes without a new version number.
const v1 = require('./vendor/v1');

const TEMPLATES = { v1 };
const LATEST = 'v1';

module.exports = {
  TEMPLATES,
  LATEST,
  get: (version) => TEMPLATES[version],
  latest: () => TEMPLATES[LATEST]
};

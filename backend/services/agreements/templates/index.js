// Released template versions. New agreements use LATEST. An old agreement is rebuilt from its record with the template
// version recorded on it, so a released version must never change: manifest.json holds the SHA-256 of every released
// source file, and a test fails when a released file changes without a new version number.
const v1 = require('./vendor/v1');
const v2 = require('./vendor/v2');

const TEMPLATES = { v1, v2 };
const LATEST = 'v2';

module.exports = {
  TEMPLATES,
  LATEST,
  get: (version) => TEMPLATES[version],
  latest: () => TEMPLATES[LATEST]
};

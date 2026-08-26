const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const lettersOnly = (value) => (value || '').replace(/[^a-zA-Z]/g, '');

/**
 * Validate and split a project name into Client-Motive parts.
 * Exactly one hyphen required; each side must contain ≥3 letters.
 * Kept for the legacy/direct-API `{ name }` path (e.g. MCP create_project).
 */
const parseProjectName = (rawName) => {
  const trimmed = (rawName || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Project name is required.' };
  }

  const hyphenCount = (trimmed.match(/-/g) || []).length;
  if (hyphenCount === 0) {
    return {
      valid: false,
      error: 'Project name must include exactly one hyphen (format: Client-Motive).'
    };
  }
  if (hyphenCount > 1) {
    return {
      valid: false,
      error: 'Project name must include exactly one hyphen (format: Client-Motive).'
    };
  }

  const [rawClient, rawMotive] = trimmed.split('-');
  const clientPart = rawClient.trim();
  const motivePart = rawMotive.trim();

  if (lettersOnly(clientPart).length < 3) {
    return {
      valid: false,
      error: 'The client part (before the hyphen) must contain at least 3 letters.'
    };
  }
  if (lettersOnly(motivePart).length < 3) {
    return {
      valid: false,
      error: 'The motive part (after the hyphen) must contain at least 3 letters.'
    };
  }

  return { valid: true, clientPart, motivePart, normalizedName: `${clientPart}-${motivePart}` };
};

/**
 * Client-part for the stored project name: full companyName with spaces → hyphens.
 */
const deriveNameClientPart = (companyName) =>
  (companyName || '').trim().replace(/\s+/g, '-');

/**
 * 3-letter client prefix for project codes, from the full companyName.
 */
const deriveCodeClientPrefix = (companyName) =>
  lettersOnly(companyName).toUpperCase().slice(0, 3);

/**
 * Validate a Motive part (≥3 letters after stripping non-letters).
 */
const validateMotive = (rawMotive) => {
  const motive = (rawMotive || '').trim();
  if (!motive) {
    return { valid: false, error: 'Motive is required.' };
  }
  if (lettersOnly(motive).length < 3) {
    return {
      valid: false,
      error: 'The motive part (after the hyphen) must contain at least 3 letters.'
    };
  }
  return { valid: true, motive };
};

/**
 * Derive a code prefix like ABC-WEB from client/motive parts.
 */
const deriveCodePrefix = (clientPart, motivePart) => {
  const clientCode = lettersOnly(clientPart).toUpperCase().slice(0, 3);
  const motiveCode = lettersOnly(motivePart).toUpperCase().slice(0, 3);
  return `${clientCode}-${motiveCode}`;
};

module.exports = {
  parseProjectName,
  deriveNameClientPart,
  deriveCodeClientPrefix,
  validateMotive,
  deriveCodePrefix,
  escapeRegex,
  lettersOnly
};

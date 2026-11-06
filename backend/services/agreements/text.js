// Text hygiene for everything that ends up in an agreement. The PDF is not HTML, so nothing here is HTML-escaped:
// the legal text must keep &, < and quotes exactly as typed.

// Control characters (except newline), zero-width characters and bidirectional overrides/isolates.
// The two sentinel characters the renderer uses for draft placeholders (U+0001, U+0002) and cross-reference tokens
// (U+0003, U+0004) are control characters, so user input can never contain them.
const HIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

// One text value: NFC, no hidden characters, single spaces, at most one blank line in a row, trimmed.
function cleanText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\r\n?/g, '\n')
    .normalize('NFC')
    .replace(HIDDEN, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Single-line variant (names, addresses): newlines become spaces.
const cleanLine = (value) => cleanText(value).replace(/\n+/g, ' ');

module.exports = { cleanText, cleanLine, HIDDEN };

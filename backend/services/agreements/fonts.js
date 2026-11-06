// The bundled Carlito fonts (SIL OFL, metric-compatible with Calibri) and a glyph check. Carlito has Latin, Greek and
// Cyrillic plus the rupee sign but no Indic scripts, so text with other characters is refused instead of printing boxes.
const path = require('path');
const PDFDocument = require('pdfkit');

const DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');
const FONT_FILES = {
  regular: path.join(DIR, 'Carlito-Regular.ttf'),
  bold: path.join(DIR, 'Carlito-Bold.ttf'),
  italic: path.join(DIR, 'Carlito-Italic.ttf'),
  boldItalic: path.join(DIR, 'Carlito-BoldItalic.ttf')
};

let regularFont = null;
// Loaded on first use (importing this file reads nothing).
function loadRegular() {
  if (!regularFont) {
    const doc = new PDFDocument({ autoFirstPage: false });
    doc.font(FONT_FILES.regular);
    regularFont = doc._font.font; // the fontkit font behind PDFKit's embedded font
  }
  return regularFont;
}

const supportsCodePoint = (cp) => cp === 10 || loadRegular().hasGlyphForCodePoint(cp);

// Returns true when every character of `text` can be drawn in Carlito.
function supportsText(text) {
  for (const ch of String(text)) if (!supportsCodePoint(ch.codePointAt(0))) return false;
  return true;
}

module.exports = { FONT_FILES, supportsText, supportsCodePoint };

// The only code that draws an agreement. It takes the document model (see model.js) and returns a PDF buffer.
// Layout is done first, with the position of every line decided here (so pagination rules are exact); header, footer,
// curves and the draft watermark are drawn on every page afterwards (bufferPages), so "Page n of N" is right and no
// content can run under them (LAYOUT holds the boxes, and renderPdf reports the content extent of each page).
const path = require('path');
const PDFDocument = require('pdfkit');
const { FONT_FILES } = require('./fonts');
const { PH_OPEN, PH_CLOSE } = require('./numbering');

const LOGO = path.join(__dirname, '..', '..', 'assets', 'logo.png');

const C = { crimson: '#9E1217', bright: '#B4171F', charcoal: '#2E2E2E', text: '#333333', rose: '#F6ECEC', border: '#D9C3C4', muted: '#6B6B6B' };

const W = 595.28;
const H = 841.89;
const ML = 54;
const CW = W - ML * 2;
const LAYOUT = {
  pageWidth: W,
  pageHeight: H,
  marginLeft: ML,
  contentWidth: CW,
  firstTop: 172, // page 1 content starts below the full header
  contTop: 96, // later pages start below the compact swoosh
  bottom: 752, // content never goes below this line (footer text starts at 770, the band at about 790)
  header1: { top: 0, bottom: 150 },
  headerN: { top: 0, bottom: 84 },
  footer: { top: 764, bottom: H }
};

const BODY_STD = 10.5;
const LINE_STD = 14;
// The short (individual) agreement is set slightly tighter so that it stays within 5 pages.
const BODY_COMPACT = 10;
const LINE_COMPACT = 12.8;
const INDENT = { 1: 34, 2: 58, 3: 80 };

const isPlaceholderPair = (s) => s.includes(PH_OPEN);

// Placeholders print as [label] in a draft. Spaces inside one are non-breaking so it is never split across lines.
function prepare(text, draft) {
  const out = String(text).replace(new RegExp(`${PH_OPEN}([^${PH_CLOSE}]*)${PH_CLOSE}`, 'g'), (m, label) => `${PH_OPEN}${label.replace(/ /g, ' ')}${PH_CLOSE}`);
  if (!draft && isPlaceholderPair(out)) throw new Error('A final agreement cannot contain placeholders');
  return out;
}

const shown = (s) => s.split(PH_OPEN).join('[').split(PH_CLOSE).join(']');

async function renderPdf(model, { draft = false, created = null } = {}) {
  const meta = model.meta;
  const BODY = model.compact ? BODY_COMPACT : BODY_STD;
  const LINE = model.compact ? LINE_COMPACT : LINE_STD;
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    autoFirstPage: false,
    bufferPages: true,
    info: { Title: meta.title || 'Agreement', Author: meta.legalName || '', Creator: meta.legalName || '', Producer: meta.legalName || '', Subject: meta.reference || '', ...(created ? { CreationDate: created, ModDate: created } : {}) }
  });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  doc.registerFont('R', FONT_FILES.regular);
  doc.registerFont('B', FONT_FILES.bold);
  doc.registerFont('I', FONT_FILES.italic);
  doc.registerFont('BI', FONT_FILES.boldItalic);

  const extents = []; // per page: { top, bottom } of drawn content
  let y = 0;
  let pageIndex = -1;

  const newPage = () => {
    doc.addPage({ size: 'A4', margin: 0 });
    pageIndex += 1;
    y = pageIndex === 0 ? LAYOUT.firstTop : LAYOUT.contTop;
    extents[pageIndex] = { top: y, bottom: y };
  };
  const mark = (y0, y1) => {
    const e = extents[pageIndex];
    e.top = Math.min(e.top, y0);
    e.bottom = Math.max(e.bottom, y1);
  };
  const ensure = (h) => { if (y + h > LAYOUT.bottom) newPage(); };
  const setFont = (name, size) => doc.font(name).fontSize(size);
  const widthOf = (s) => doc.widthOfString(shown(s));

  // Greedy word wrap that honours newlines in the text and splits a word that is wider than the line.
  function wrap(text, width, font = 'R', size = BODY) {
    setFont(font, size);
    const lines = [];
    for (const para of prepare(text, draft).split('\n')) {
      if (para === '') { lines.push(''); continue; }
      let line = '';
      for (const word of para.split(' ')) {
        const tryLine = line ? `${line} ${word}` : word;
        if (widthOf(tryLine) <= width) { line = tryLine; continue; }
        if (line) { lines.push(line); line = ''; }
        let rest = word;
        while (widthOf(rest) > width) {
          let n = rest.length;
          while (n > 1 && widthOf(rest.slice(0, n)) > width) n -= 1;
          lines.push(rest.slice(0, n));
          rest = rest.slice(n);
        }
        line = rest;
      }
      lines.push(line);
    }
    return lines;
  }

  // Draws one line at (x, y), with the yellow highlight behind draft placeholders.
  function drawLine(line, x, yy, font, size, color = C.text) {
    setFont(font, size);
    if (draft && line.includes(PH_OPEN)) {
      let from = 0;
      while (true) {
        const a = line.indexOf(PH_OPEN, from);
        if (a < 0) break;
        const b = line.indexOf(PH_CLOSE, a);
        if (b < 0) break;
        const x0 = x + widthOf(line.slice(0, a));
        doc.save().rect(x0 - 1, yy - 1, widthOf(line.slice(a, b + 1)) + 2, size * 1.25).fill('#FFF3A3').restore();
        from = b + 1;
      }
    }
    doc.fillColor(color).text(shown(line), x, yy, { lineBreak: false });
  }

  // Places `lines` from the current y, breaking across pages without leaving a single line alone at the top or bottom.
  function flow(lines, x, width, { font = 'R', size = BODY, color = C.text, lineH = LINE, label = null, labelFont = 'B', labelX = x } = {}) {
    let i = 0;
    let first = true;
    while (i < lines.length) {
      const left = lines.length - i;
      let k = Math.floor((LAYOUT.bottom - y) / lineH);
      if (k >= left) k = left;
      else if (left <= 3) k = 0; // a short block moves whole
      else if (k < 2) k = 0;
      else if (left - k === 1) k -= 1; // never leave one line behind
      if (k === 0) { newPage(); continue; }
      const top = y;
      for (let j = 0; j < k; j += 1) {
        if (first && label && j === 0) drawLine(label, labelX, y, labelFont, size, color === C.text ? C.text : color);
        if (lines[i + j]) drawLine(lines[i + j], x, y, font, size, color);
        y += lineH;
      }
      mark(top, y);
      first = false;
      i += k;
    }
  }

  function paragraph(text, { x = ML, indent = 0, font = 'R', size = BODY, color = C.text, label = null, gap = 5, labelFont = 'B' } = {}) {
    const lines = wrap(text, CW - indent, font, size);
    flow(lines, x + indent, CW - indent, { font, size, color, label, labelFont, labelX: x });
    y += gap;
  }

  function table(block) {
    const widths = block.widths.map((f) => f * CW);
    const pad = 5;
    const cellLines = (row, bold) => row.map((c, i) => wrap(c, widths[i] - pad * 2, bold ? 'B' : 'R', 9.5));
    const headLines = cellLines(block.headers, true);
    const rowH = (lines) => Math.max(...lines.map((l) => l.length)) * 13 + pad * 2;
    const headH = rowH(headLines);
    const draw = (lines, h, fill, bold, textColor) => {
      let x = ML;
      lines.forEach((cell, ci) => {
        doc.save().rect(x, y, widths[ci], h);
        if (fill) doc.fillAndStroke(fill, C.border); else doc.stroke(C.border);
        doc.restore();
        cell.forEach((ln, li) => { if (ln) drawLine(ln, x + pad, y + pad + li * 13, bold ? 'B' : 'R', 9.5, textColor); });
        x += widths[ci];
      });
      mark(y, y + h);
      y += h;
    };
    const rows = block.rows.map((r, ri) => {
      const bold = block.totalRow && ri === block.rows.length - 1;
      return { lines: cellLines(r, bold), bold, ri };
    });
    ensure(headH + (rows[0] ? rowH(rows[0].lines) : 0) + 4);
    draw(headLines, headH, C.crimson, true, '#FFFFFF');
    rows.forEach((r) => {
      const h = rowH(r.lines);
      if (y + h > LAYOUT.bottom) { newPage(); draw(headLines, headH, C.crimson, true, '#FFFFFF'); }
      draw(r.lines, h, r.ri % 2 === 1 ? C.rose : '#FFFFFF', r.bold, C.text);
    });
    y += 10;
  }

  function signature(b) {
    if (b.company.date !== undefined) { signatureFlare(b); return; }
    const colW = (CW - 30) / 2;
    const cols = [
      { x: ML, head: `For ${b.company.name}`, name: b.company.signer, role: b.company.designation },
      { x: ML + colW + 30, head: `For ${b.vendor.name}`, name: b.vendor.signer, role: b.vendor.designation }
    ];
    const heads = cols.map((c) => wrap(c.head, colW, 'B', BODY));
    const names = cols.map((c) => wrap(c.name, colW, 'R', BODY));
    const roles = cols.map((c) => wrap(c.role, colW, 'R', BODY));
    const maxHead = Math.max(...heads.map((h) => h.length));
    const maxName = Math.max(...names.map((n) => n.length));
    const maxRole = Math.max(...roles.map((n) => n.length));
    const stampLines = b.stamp ? wrap(b.stamp, CW, 'I', 9.5) : [];
    const witnessH = b.witnesses ? 18 + 2 * 66 : 0;
    const total = 28 + stampLines.length * 13 + maxHead * LINE + 44 + 8 + (maxName + maxRole) * LINE + 2 * 22 + 12 + witnessH + 6;
    ensure(total); // the whole block moves to the next page when it does not fit: it is never split
    const top = y;
    setFont('B', 12);
    drawLine('Signatures', ML, y, 'B', 12, C.crimson);
    y += 22;
    stampLines.forEach((ln) => { drawLine(ln, ML, y, 'I', 9.5, C.muted); y += 13; });
    y += 6;
    cols.forEach((c, i) => {
      let yy = y;
      heads[i].forEach((ln) => { drawLine(ln, c.x, yy, 'B', BODY); yy += LINE; });
      yy = y + maxHead * LINE + 44;
      doc.save().moveTo(c.x, yy).lineTo(c.x + colW, yy).lineWidth(0.8).stroke(C.charcoal).restore();
      yy += 8;
      names[i].forEach((ln) => { drawLine(ln, c.x, yy, 'R', BODY); yy += LINE; });
      roles[i].forEach((ln) => { drawLine(ln, c.x, yy, 'R', BODY); yy += LINE; });
      yy += 4;
      ['Date', 'Place'].forEach((lab) => {
        drawLine(`${lab}:`, c.x, yy, 'R', BODY);
        doc.save().moveTo(c.x + widthOf(`${lab}: `) + 4, yy + 11).lineTo(c.x + colW, yy + 11).lineWidth(0.5).stroke(C.border).restore();
        yy += 22;
      });
    });
    y += 44 + maxHead * LINE + 8 + (maxName + maxRole) * LINE + 4 + 2 * 22 + 8;
    if (b.witnesses) witnessLines(cols, colW);
    mark(top, y);
    y += 8;
  }

  // Two witness columns (Name, Signature, Address), drawn under the signatures.
  function witnessLines(cols, colW) {
    drawLine('Witnesses', ML, y, 'B', BODY, C.crimson);
    y += 18;
    cols.forEach((c, i) => {
      let yy = y;
      drawLine(`Witness ${i + 1}`, c.x, yy, 'B', 9.5);
      yy += 16;
      ['Name', 'Signature', 'Address'].forEach((lab) => {
        drawLine(`${lab}:`, c.x, yy, 'R', 9.5);
        doc.save().moveTo(c.x + widthOf(`${lab}: `) + 8, yy + 10).lineTo(c.x + colW, yy + 10).lineWidth(0.5).stroke(C.border).restore();
        yy += 16;
      });
    });
    y += 66;
  }

  // Signature block of template v2 (both formats). The Company column has no signing space or line: its heading, the
  // founder's name and designation, then the agreement date and the place, printed. The vendor column keeps its
  // signature space and line, name, designation and blank date and place lines. Columns are top-aligned; nothing is
  // pushed down to line the two up, and the whole block moves to the next page when it does not fit.
  function signatureFlare(b) {
    const colW = (CW - 30) / 2;
    const SIGN = model.compact ? 40 : 44; // height of the vendor's signing space
    const ROW = model.compact ? 19 : 22; // Date and Place rows
    const cols = [
      { x: ML, head: `For ${b.company.name}`, name: b.company.signer, role: b.company.designation },
      { x: ML + colW + 30, head: b.vendor.heading || `For ${b.vendor.name}`, name: b.vendor.signer, role: b.vendor.designation }
    ];
    const lines = (text) => (text ? wrap(text, colW, 'R', BODY) : []);
    const heads = cols.map((c) => wrap(c.head, colW, 'B', BODY));
    const names = cols.map((c) => lines(c.name));
    const roles = cols.map((c) => lines(c.role));
    const dates = lines(`Date: ${b.company.date}`);
    const places = lines(`Place: ${b.company.place}`);
    const companyH = (heads[0].length + names[0].length + roles[0].length) * LINE + 8 + (dates.length + places.length) * LINE + 4;
    const vendorH = heads[1].length * LINE + SIGN + 8 + (names[1].length + roles[1].length) * LINE + 4 + 2 * ROW;
    const colH = Math.max(companyH, vendorH);
    const stampLines = b.stamp ? wrap(b.stamp, CW, 'I', 9.5) : [];
    const witnessH = b.witnesses ? 18 + 2 * 66 : 0;
    ensure(28 + stampLines.length * 13 + colH + 12 + witnessH + 6);
    const top = y;
    drawLine('Signatures', ML, y, 'B', 12, C.crimson);
    y += 22;
    stampLines.forEach((ln) => { drawLine(ln, ML, y, 'I', 9.5, C.muted); y += 13; });
    y += 6;
    // Company column
    let yy = y;
    [...heads[0].map((t) => [t, 'B']), ...names[0].map((t) => [t, 'R']), ...roles[0].map((t) => [t, 'R'])].forEach(([t, f]) => { drawLine(t, cols[0].x, yy, f, BODY); yy += LINE; });
    yy += 8;
    [...dates, ...places].forEach((t) => { drawLine(t, cols[0].x, yy, 'R', BODY); yy += LINE; });
    // Vendor column
    yy = y;
    heads[1].forEach((t) => { drawLine(t, cols[1].x, yy, 'B', BODY); yy += LINE; });
    yy += SIGN;
    doc.save().moveTo(cols[1].x, yy).lineTo(cols[1].x + colW, yy).lineWidth(0.8).stroke(C.charcoal).restore();
    yy += 8;
    [...names[1], ...roles[1]].forEach((t) => { drawLine(t, cols[1].x, yy, 'R', BODY); yy += LINE; });
    yy += 4;
    ['Date', 'Place'].forEach((lab) => {
      drawLine(`${lab}:`, cols[1].x, yy, 'R', BODY);
      doc.save().moveTo(cols[1].x + widthOf(`${lab}: `) + 4, yy + 11).lineTo(cols[1].x + colW, yy + 11).lineWidth(0.5).stroke(C.border).restore();
      yy += ROW;
    });
    y += colH + 8;
    if (b.witnesses) witnessLines(cols, colW);
    mark(top, y);
    y += 8;
  }

  newPage();
  for (const b of model.blocks) {
    switch (b.t) {
      case 'title': {
        // Centred and in capitals, as on the reference letter
        const lines = wrap(b.text.toUpperCase(), CW, 'B', 20);
        ensure(lines.length * 26 + 40);
        const top = y;
        lines.forEach((ln) => { setFont('B', 20); drawLine(ln, ML + (CW - widthOf(ln)) / 2, y, 'B', 20, C.crimson); y += 26; });
        if (b.subtitle) {
          wrap(b.subtitle, CW, 'I', 10.5).forEach((ln) => { setFont('I', 10.5); drawLine(ln, ML + (CW - widthOf(ln)) / 2, y + 2, 'I', 10.5, C.muted); y += 15; });
        }
        mark(top, y);
        y += 10;
        break;
      }
      case 'meta': {
        ensure(30);
        drawLine(b.left, ML, y, 'B', 10, C.text);
        setFont('B', 10);
        const rw = widthOf(b.right);
        drawLine(b.right, ML + CW - rw, y, 'B', 10, C.text);
        doc.save().moveTo(ML, y + 16).lineTo(ML + CW, y + 16).lineWidth(0.8).stroke(C.crimson).restore();
        mark(y, y + 16);
        y += 28;
        break;
      }
      case 'heading': {
        ensure(LINE * 3);
        drawLine(b.text.toUpperCase(), ML, y, 'B', 10.5, C.crimson);
        mark(y, y + LINE);
        y += LINE + 4;
        break;
      }
      case 'party':
        paragraph(b.text, { indent: 28, label: b.label, gap: 8 });
        break;
      case 'section': {
        const lines = wrap(b.text.toUpperCase(), CW - 34, 'B', 11.5);
        y += 8;
        ensure(lines.length * 17 + LINE * 2 + 6); // a heading is never the last thing on a page
        flow(lines, ML + 34, CW - 34, { font: 'B', size: 11.5, color: C.crimson, lineH: 17, label: b.label, labelFont: 'B', labelX: ML });
        y += 3;
        break;
      }
      case 'clause': {
        const lvl = b.level;
        const x = lvl === 1 ? ML : ML + INDENT[lvl - 1];
        const indent = INDENT[lvl] - (lvl === 1 ? 0 : INDENT[lvl - 1]);
        paragraph(b.text, { x, indent, label: b.label, labelFont: 'R', gap: lvl === 1 ? (model.compact ? 4 : 5) : (model.compact ? 2 : 3) });
        break;
      }
      case 'para':
        paragraph(b.text, { gap: 6 });
        break;
      case 'schedule': {
        if (b.text.startsWith('Schedule A') && !b.inline) newPage();
        else { y += 8; ensure(LINE * 5); }
        drawLine(b.text, ML, y, 'B', 14, C.crimson);
        mark(y, y + 20);
        y += 28;
        break;
      }
      case 'table':
        table(b);
        break;
      case 'signature':
        y += model.compact ? 4 : 10;
        signature(b);
        break;
      default:
        throw new Error(`Unknown block type "${b.t}"`);
    }
  }

  // ---------------------------------------------------------------- decoration, now that the page count is known
  const total = pageIndex + 1;
  const brand = (meta.brandName || meta.legalName || '').toUpperCase();
  const siteLine = [meta.website, meta.letterheadLocation].filter(Boolean).join(' | ');
  const footerLine = `${[meta.brandName || meta.legalName, meta.website, meta.letterheadLocation].filter(Boolean).join(' | ')}  •  Page `;
  const bezier = (fill, d) => doc.save().path(d).fill(fill).restore();

  for (let p = 0; p < total; p += 1) {
    doc.switchToPage(p);
    // Top swoosh (as on the reference letter): a crimson sweep from the top centre to the right edge, a darker corner.
    const scale = p === 0 ? 1 : 0.55;
    const sw = (x) => Math.round(x * scale * 100) / 100;
    bezier(C.crimson, `M${W - (W - 216) * (p === 0 ? 1 : 0.7)} 0 L${W} 0 L${W} ${sw(128)} C${W - 125} ${sw(96)} ${W - 265 * (p === 0 ? 1 : 0.7)} ${sw(30)} ${W - (W - 216) * (p === 0 ? 1 : 0.7)} 0 Z`);
    bezier(C.bright, `M${W - (W - 262) * (p === 0 ? 1 : 0.7)} 0 L${W} 0 L${W} ${sw(110)} C${W - 115} ${sw(84)} ${W - 245 * (p === 0 ? 1 : 0.7)} ${sw(24)} ${W - (W - 262) * (p === 0 ? 1 : 0.7)} 0 Z`);
    bezier(C.charcoal, `M${W - 90} 0 L${W} 0 L${W} ${sw(58)} C${W - 25} ${sw(44)} ${W - 55} ${sw(20)} ${W - 90} 0 Z`);
    if (p === 0) {
      doc.save().image(LOGO, 2, -8, { fit: [160, 160] }).restore();
      doc.font('B').fontSize(8).fillColor(C.crimson).text(brand, ML, 114, { width: CW - 32, align: 'right', lineBreak: false });
      doc.font('R').fontSize(8).fillColor(C.muted).text(siteLine, ML, 125, { width: CW - 32, align: 'right', lineBreak: false });
    }
    // Footer band: charcoal along the bottom with a crimson swoosh rising at the right.
    bezier(C.charcoal, `M0 ${H - 30} L${W} ${H - 30} L${W} ${H} L0 ${H} Z`);
    bezier(C.crimson, `M400 ${H} C405 ${H - 25} 425 ${H - 42} 470 ${H - 42} L${W} ${H - 42} L${W} ${H} Z`);
    doc.font('R').fontSize(8.5).fillColor(C.text).text(`${footerLine}${p + 1} of ${total}`, ML, 772, { width: CW, align: 'center', lineBreak: false });
    if (draft) {
      doc.save();
      doc.fillOpacity(0.09).rotate(-45, { origin: [W / 2, H / 2] });
      doc.font('B').fontSize(130).fillColor(C.crimson).text('DRAFT', 0, H / 2 - 62, { width: W, align: 'center', lineBreak: false });
      doc.restore();
    }
  }

  doc.end();
  await done;
  return { buffer: Buffer.concat(chunks), pages: total, extents };
}

module.exports = { renderPdf, LAYOUT };

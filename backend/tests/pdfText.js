// Test helper (not a test file): pulls the text, and where each line sits, out of a PDF written by PDFKit with embedded
// TrueType fonts, using nothing but Node. It reads the ToUnicode map of each font to turn glyph ids back into characters.
// Result: pages[] of { items: [{ text, x, y, font, size }] } with y measured from the top of the page, in points.
const zlib = require('zlib');

function parseObjects(buf) {
  const s = buf.toString('latin1');
  const objs = new Map();
  const re = /(\d+) 0 obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const id = Number(m[1]);
    const bodyStart = re.lastIndex;
    const streamAt = s.indexOf('stream', bodyStart);
    const endAt = s.indexOf('endobj', bodyStart);
    if (streamAt !== -1 && streamAt < endAt) {
      const dict = s.slice(bodyStart, streamAt);
      const lenMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      let dataStart = streamAt + 'stream'.length;
      if (s[dataStart] === '\r') dataStart += 1;
      if (s[dataStart] === '\n') dataStart += 1;
      const len = lenMatch ? Number(lenMatch[1]) : s.indexOf('endstream', dataStart) - dataStart;
      let data = buf.subarray(dataStart, dataStart + len);
      if (/\/FlateDecode/.test(dict)) data = zlib.inflateSync(data);
      objs.set(id, { dict, data });
      re.lastIndex = dataStart + len;
    } else {
      objs.set(id, { dict: s.slice(bodyStart, endAt), data: null });
    }
  }
  return objs;
}

function parseCMap(text) {
  const map = new Map();
  const uni = (hex) => Buffer.from(hex.replace(/\s+/g, ''), 'hex').swap16().toString('utf16le');
  for (const block of text.split('beginbfchar').slice(1)) {
    const body = block.split('endbfchar')[0];
    for (const m of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1], 16), uni(m[2]));
  }
  for (const block of text.split('beginbfrange').slice(1)) {
    const body = block.split('endbfrange')[0];
    // <lo> <hi> [<u1> <u2> ...]   or   <lo> <hi> <base>
    for (const m of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([^\]]*)\]|<([0-9a-fA-F]+)>)/g)) {
      const lo = parseInt(m[1], 16);
      if (m[3] !== undefined) {
        [...m[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].forEach((u, i) => map.set(lo + i, uni(u[1])));
      } else {
        const hi = parseInt(m[2], 16);
        const base = parseInt(m[4], 16);
        for (let g = lo; g <= hi; g += 1) map.set(g, String.fromCodePoint(base + (g - lo)));
      }
    }
  }
  return map;
}

function extract(buf) {
  const objs = parseObjects(buf);
  // font resource name -> cmap
  const fonts = new Map();
  for (const { dict } of objs.values()) {
    const fm = /\/Font\s*<<([^>]*)>>/.exec(dict || '');
    if (!fm) continue;
    for (const f of fm[1].matchAll(/\/(F\d+)\s+(\d+) 0 R/g)) {
      const fontObj = objs.get(Number(f[2]));
      const tu = fontObj && /\/ToUnicode\s+(\d+) 0 R/.exec(fontObj.dict);
      if (tu && objs.get(Number(tu[1])) && objs.get(Number(tu[1])).data) fonts.set(f[1], parseCMap(objs.get(Number(tu[1])).data.toString('latin1')));
    }
  }
  const pageIds = [...objs.entries()].filter(([, o]) => /\/Type\s*\/Page\b(?!s)/.test(o.dict || '')).map(([id]) => id).sort((a, b) => a - b);
  return pageIds.map((id) => {
    const cm = /\/Contents\s+(\d+) 0 R/.exec(objs.get(id).dict);
    const content = cm ? objs.get(Number(cm[1])).data.toString('latin1') : '';
    const items = [];
    let font = null;
    let size = 0;
    let pos = [0, 0];
    const re = /\/(F\d+)\s+([\d.]+)\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|\[((?:<[0-9a-fA-F]*>|\s|-?[\d.]+)*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g;
    let m;
    while ((m = re.exec(content))) {
      if (m[1]) { font = m[1]; size = Number(m[2]); } else if (m[3] !== undefined) { pos = [Number(m[7]), Number(m[8])]; } else {
        const cmap = fonts.get(font);
        if (!cmap) continue;
        const hexes = m[9] !== undefined ? [...m[9].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => x[1]) : [m[10]];
        let text = '';
        for (const hex of hexes) for (let i = 0; i + 4 <= hex.length; i += 4) text += cmap.get(parseInt(hex.slice(i, i + 4), 16)) || '';
        items.push({ text, x: pos[0], y: pos[1], font, size });
      }
    }
    return { items };
  });
}

// Plain text of the whole document, page by page, one line per drawn line.
const textOf = (pages) => pages.map((p) => p.items.map((i) => i.text).join('\n')).join('\n');

module.exports = { extract, textOf };

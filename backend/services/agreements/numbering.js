// Builds the ordered list of blocks that make up an agreement, numbering clauses as they are added so that skipping an
// optional section never leaves a gap. Cross-references are written as tokens while building and resolved at the end,
// so a clause can refer to one that comes later.
//
// Placeholders: a missing value is written as U+0001 label U+0002. Only a preview of incomplete input contains them
// (generation refuses incomplete input), and the renderer prints them as highlighted [label] in a draft.
// Cross-reference tokens are U+0003 id U+0004. User text can contain neither (see text.js).
const PH_OPEN = '\u0001';
const PH_CLOSE = '\u0002';
const REF_OPEN = '\u0003';
const REF_CLOSE = '\u0004';

const alpha = (i) => `(${String.fromCharCode(97 + i)})`;
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
const roman = (i) => `(${ROMAN[i] || i + 1})`;

class DocBuilder {
  constructor() {
    this.blocks = [];
    this.ids = {};
    this.sectionNo = 0;
    this.clauseNo = 0;
    this.placeholders = 0;
  }

  add(block) { this.blocks.push(block); return this; }

  // A value, or a visible placeholder when it is empty.
  v(value, label) {
    if (value !== '' && value !== null && value !== undefined) return String(value);
    this.placeholders += 1;
    return `${PH_OPEN}${label || 'to be completed'}${PH_CLOSE}`;
  }

  ref(id) { return `${REF_OPEN}${id}${REF_CLOSE}`; }

  section(id, text) {
    this.sectionNo += 1;
    this.clauseNo = 0;
    this.ids[id] = String(this.sectionNo);
    return this.add({ t: 'section', label: `${this.sectionNo}.`, text });
  }

  // `subs` is a list of strings or { text, subs: [strings] }.
  clause(text, { id, subs = [] } = {}) {
    this.clauseNo += 1;
    const label = `${this.sectionNo}.${this.clauseNo}`;
    if (id) this.ids[id] = label;
    this.add({ t: 'clause', level: 1, label, text });
    subs.forEach((s, i) => {
      const sub = typeof s === 'string' ? { text: s } : s;
      this.add({ t: 'clause', level: 2, label: alpha(i), text: sub.text });
      (sub.subs || []).forEach((ss, j) => this.add({ t: 'clause', level: 3, label: roman(j), text: ss }));
    });
    return label;
  }

  finish() {
    const resolve = (text) => String(text).replace(new RegExp(`${REF_OPEN}([a-z0-9_]+)${REF_CLOSE}`, 'g'), (m, id) => {
      if (!(id in this.ids)) throw new Error(`Unknown cross-reference "${id}"`);
      return this.ids[id];
    });
    const walk = (value) => {
      if (typeof value === 'string') return resolve(value);
      if (Array.isArray(value)) return value.map(walk);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, walk(x)]));
      return value;
    };
    return { blocks: walk(this.blocks), placeholders: this.placeholders };
  }
}

module.exports = { DocBuilder, PH_OPEN, PH_CLOSE };

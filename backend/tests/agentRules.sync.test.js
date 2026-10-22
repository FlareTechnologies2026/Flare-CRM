// AGENTS.md and CLAUDE.md must carry the identical safety-rules block. This test only reads files.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const START = '<!-- SAFETY-RULES:START -->';
const END = '<!-- SAFETY-RULES:END -->';
const root = path.join(__dirname, '..', '..');

function block(file) {
  const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(text.split(START).length, 2, `${file}: expected exactly one ${START}`);
  assert.equal(text.split(END).length, 2, `${file}: expected exactly one ${END}`);
  const s = text.indexOf(START);
  const e = text.indexOf(END);
  assert.ok(s < e, `${file}: markers are in the wrong order`);
  return text.slice(s, e + END.length).trim();
}

test('AGENTS.md and CLAUDE.md contain the identical safety-rules block', () => {
  const a = block('AGENTS.md');
  const c = block('CLAUDE.md');
  assert.ok(a.length > 1000, 'the rules block looks empty');
  assert.equal(a, c);
});

test('the block still carries the original branching rules', () => {
  const a = block('AGENTS.md');
  assert.match(a, /Do not create a new branch without asking first/);
  assert.match(a, /more than ~500 lines of code/);
  assert.match(a, /Never commit or push unless the user asks you to/);
});

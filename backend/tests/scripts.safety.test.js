// Proves that importing a script does nothing, WITHOUT importing any script: every file in seeds/, scripts/ and
// dangerous-scripts/ is read as text. The checks are deliberately conservative; a false alarm is cheaper than a wiped database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIRS = ['seeds', 'scripts', 'dangerous-scripts'];
const RISKY = /mongoose\.connect|\.deleteMany\(|\.deleteOne\(|dropDatabase|\.drop\(|\.updateMany\(|\.updateOne\(|\.bulkWrite\(|\.insertMany\(|\.create\(|\.remove\(|\.save\(|process\.exit\(|\.config\(/;

function jsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : e.name.endsWith('.js') ? [p] : [];
  });
}
const files = DIRS.flatMap((d) => jsFiles(path.join(ROOT, d)));
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

// The text outside the `if (require.main === module) { ... }` block, with function bodies removed (only column-0 lines are top level).
function topLevelLines(src) {
  const lines = src.split('\n');
  const out = [];
  let inGuard = false;
  for (const line of lines) {
    if (/^if \(require\.main === module\)/.test(line)) { inGuard = true; continue; }
    if (inGuard) { if (/^\}/.test(line)) inGuard = false; continue; }
    if (/^\s/.test(line) || line.trim() === '' || /^\s*(\/\/|\*|\/\*)/.test(line)) continue; // indented = inside a block; skip comments
    out.push(line);
  }
  return out;
}

test('there are script files to check', () => {
  assert.ok(files.length >= 8, `expected the seed, the moved scripts and the cron runners, found ${files.length}`);
});

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');

  test(`${rel(file)}: runs only under require.main === module`, () => {
    assert.match(src, /if \(require\.main === module\)/, 'missing the require.main guard');
  });

  test(`${rel(file)}: nothing risky or invoked at the top level`, () => {
    for (const line of topLevelLines(src)) {
      assert.doesNotMatch(line, RISKY, `top-level statement can act on import: ${line.trim()}`);
      assert.doesNotMatch(line, /^[A-Za-z_$][\w$.]*\(|^\(|^await\b/, `top-level call runs on import: ${line.trim()}`);
    }
  });

  test(`${rel(file)}: does not load .env or fall back to a database URI`, () => {
    const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n'); // comments may show examples
    assert.doesNotMatch(code, /require\(['"]dotenv['"]\)/);
    assert.doesNotMatch(code, /MONGODB_URI\s*\|\|/);
    assert.doesNotMatch(code, /['"`]mongodb(\+srv)?:\/\//, 'hardcoded connection string');
  });
}

for (const file of files.filter((f) => rel(f).startsWith('dangerous-scripts/'))) {
  test(`${rel(file)}: calls assertSafeToRun`, () => {
    assert.match(fs.readFileSync(file, 'utf8'), /assertSafeToRun\(/);
  });
}

test('the checker itself catches a script that runs on import', () => {
  const bad = "const mongoose = require('mongoose');\nmongoose.connect(process.env.X);\nmain();\n";
  const lines = topLevelLines(bad);
  assert.ok(lines.some((l) => RISKY.test(l)));
  assert.ok(lines.some((l) => /^[A-Za-z_$][\w$.]*\(/.test(l)));
  assert.doesNotMatch(bad, /if \(require\.main === module\)/);
});

// Runtime proof that importing a script does nothing: every file in seeds/, scripts/ and dangerous-scripts/ is required
// in its own child process with no MONGODB_URI, and a preload (helpers/blockDatabase.js) that throws on any database
// connection attempt. No database is involved at all. Complements scripts.safety.test.js, which reads the files as text.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PRELOAD = path.join(__dirname, 'helpers', 'blockDatabase.js');

function jsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : e.name.endsWith('.js') ? [p] : [];
  });
}
const files = ['seeds', 'scripts', 'dangerous-scripts'].flatMap((d) => jsFiles(path.join(ROOT, d)));

// emailService builds its Resend client when it is loaded and throws without a key; a dummy one is enough (the network is blocked too).
const cleanEnv = { ...process.env, NODE_ENV: 'test', RESEND_API_KEY: 're_dummy_key_for_import_test' };
for (const k of ['MONGODB_URI', 'ALLOW_DESTRUCTIVE_SCRIPTS']) delete cleanEnv[k];

test('there are scripts to import', () => assert.ok(files.length >= 8));

for (const file of files) {
  test(`importing ${path.relative(ROOT, file).split(path.sep).join('/')} connects to nothing and exits cleanly`, () => {
    const r = spawnSync(process.execPath, ['-r', PRELOAD, '-e', `require(${JSON.stringify(file)})`], {
      cwd: ROOT, env: cleanEnv, encoding: 'utf8', timeout: 30000
    });
    assert.equal(r.error, undefined, `did not finish: ${r.error && r.error.message}`);
    assert.equal(r.status, 0, `exit code ${r.status}\n${r.stderr}`);
    assert.match(r.stdout, /__CONNECT_ATTEMPTS__=0\b/, 'a database connection was attempted on import');
  });
}

test('the blocker really works: a file that connects on import fails this check', () => {
  const r = spawnSync(process.execPath, ['-r', PRELOAD, '-e', "try { require('mongoose').connect('mongodb://127.0.0.1:1/x'); } catch (e) {}"], {
    cwd: ROOT, env: cleanEnv, encoding: 'utf8', timeout: 30000
  });
  assert.match(r.stdout, /__CONNECT_ATTEMPTS__=1\b/);
});

// The scheduled runners may only run from GitHub Actions: anywhere else main() refuses before it reads MONGODB_URI.
for (const name of ['archive-done-cards', 'expire-leave-applications', 'process-expense-cycle', 'purge-deleted-files']) {
  test(`run-${name}: refuses to run outside GitHub Actions`, () => {
    const file = path.join(ROOT, 'scripts', 'cron', `run-${name}.js`);
    const env = { ...cleanEnv, MONGODB_URI: 'mongodb://127.0.0.1:1/never-used' };
    delete env.GITHUB_ACTIONS;
    const code = `require(${JSON.stringify(file)}).main().then(() => process.exit(0), (e) => { console.log('REFUSED: ' + e.message); process.exit(3); })`;
    const r = spawnSync(process.execPath, ['-r', PRELOAD, '-e', code], { cwd: ROOT, env, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stdout, /REFUSED: Refusing to run/);
    assert.match(r.stdout, /__CONNECT_ATTEMPTS__=0\b/);
  });
}

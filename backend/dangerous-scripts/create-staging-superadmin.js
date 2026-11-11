// One time: creates the first superadmin in an EMPTY STAGING database so someone can log in and issue MCP keys.
// Run by a person, in a terminal used only for this (see docs/mcp.md). Writes only one User document.
//   $env:MONGODB_URI = '<staging connection string>'   (shell only, never in a file)
//   $env:STAGING_ADMIN_EMAIL = 'you@example.com'
//   npm run bootstrap:staging-admin             # dry run: prints host and database, writes nothing
//   npm run bootstrap:staging-admin -- --apply  # asks for the password twice (hidden), then creates the user
// Refuses: NODE_ENV=production, a database name without "staging", an existing superadmin or an existing user with that email.
const mongoose = require('mongoose');
const User = require('../models/User');
const { assertSafeToRun, parseMongoUri } = require('../utils/safeScript');
const { checkDatabaseName, checkEmail, checkPassword } = require('../utils/stagingAdminGuards');

// Reads one line from the terminal without echoing it. Needs a real terminal.
function promptHidden(question) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error('a hidden password prompt needs an interactive terminal'));
    process.stdout.write(question);
    let value = '';
    const finish = (err) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stdout.write('\n');
      if (err) reject(err); else resolve(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk.toString('utf8')) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish();
        if (ch === '\u0003') return finish(new Error('cancelled'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function main() {
  const scriptName = 'create-staging-superadmin';
  const { host, database, apply } = assertSafeToRun({ scriptName });
  const dbProblem = checkDatabaseName(parseMongoUri(process.env.MONGODB_URI).database);
  if (dbProblem) throw new Error(`${scriptName}: refusing: ${dbProblem}`);
  const emailProblem = checkEmail(process.env.STAGING_ADMIN_EMAIL);
  if (emailProblem) throw new Error(`${scriptName}: refusing: ${emailProblem}`);
  const email = process.env.STAGING_ADMIN_EMAIL.trim().toLowerCase();

  if (!apply) {
    console.log(`[${scriptName}] dry run. With --apply it would ask for a password, connect to ${host} / ${database}, and, if no superadmin and no user ${email} exists, create one superadmin user.`);
    return;
  }

  const password = await promptHidden('New superadmin password (hidden, 12+ characters): ');
  const pwProblem = checkPassword(password);
  if (pwProblem) throw new Error(`${scriptName}: refusing: ${pwProblem}`);
  const again = await promptHidden('Repeat the password: ');
  if (again !== password) throw new Error(`${scriptName}: refusing: the two entries do not match`);

  await mongoose.connect(process.env.MONGODB_URI);
  if (await User.exists({ role: 'superadmin' })) throw new Error(`${scriptName}: refusing: a superadmin already exists in this database`);
  if (await User.exists({ email })) throw new Error(`${scriptName}: refusing: a user with that email already exists`);
  // Created through the model so the normal password hashing hook runs.
  await User.create({ firstName: 'Staging', lastName: 'Admin', email, password, role: 'superadmin', isActive: true });
  console.log(`created superadmin ${email} in database ${database}`);
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(err.message);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = { main };

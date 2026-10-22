// Guard for scripts that touch the database. Call assertSafeToRun() first, before connecting.
// It never prints or returns the credential part of the connection string.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

class SafeScriptError extends Error {}

// Splits a MongoDB URI into scheme, host list and database name. The username and password are never kept.
// Handles mongodb:// and mongodb+srv://, several hosts, IPv6 hosts and URL-encoded (or even raw) passwords.
function parseMongoUri(uri) {
  const match = /^(mongodb(?:\+srv)?):\/\/(.*)$/i.exec(String(uri || '').trim());
  if (!match) throw new SafeScriptError('MONGODB_URI is not a mongodb:// or mongodb+srv:// URI');
  const scheme = match[1].toLowerCase();
  const rest = match[2];
  const q = rest.indexOf('?');
  const head = q < 0 ? rest : rest.slice(0, q);
  const hostStart = head.lastIndexOf('@') + 1; // everything before the last "@" is the credential part
  const slash = head.indexOf('/', hostStart);
  const hostList = head.slice(hostStart, slash < 0 ? head.length : slash);
  let database = '';
  if (slash >= 0) {
    try { database = decodeURIComponent(head.slice(slash + 1)); } catch (_) { database = head.slice(slash + 1); }
  }
  const hosts = hostList.split(',').map((h) => {
    h = h.trim();
    if (h.startsWith('[')) return h.slice(1, h.indexOf(']')).toLowerCase(); // [::1]:27017
    return h.replace(/:\d*$/, '').toLowerCase();
  }).filter(Boolean);
  if (!hosts.length) throw new SafeScriptError('MONGODB_URI has no host');
  return { scheme, hosts, database };
}

function isLocalTarget({ scheme, hosts }) {
  return scheme === 'mongodb' && hosts.every((h) => LOCAL_HOSTS.has(h));
}

function assertSafeToRun({ scriptName, destructive = false, argv = process.argv, env = process.env, log = console.log } = {}) {
  if (!scriptName) throw new SafeScriptError('assertSafeToRun needs a scriptName');
  if (env.NODE_ENV === 'production') throw new SafeScriptError(`${scriptName}: refusing to run with NODE_ENV=production`);
  if (!env.MONGODB_URI) throw new SafeScriptError(`${scriptName}: MONGODB_URI must be set explicitly in the environment (there is no default)`);

  const target = parseMongoUri(env.MONGODB_URI);
  const local = isLocalTarget(target);
  if (destructive) {
    const problems = [];
    if (!local) problems.push('the database host is not localhost / 127.0.0.1');
    if (!argv.includes('--confirm-destructive')) problems.push('the --confirm-destructive flag is missing');
    if (env.ALLOW_DESTRUCTIVE_SCRIPTS !== 'true') problems.push('ALLOW_DESTRUCTIVE_SCRIPTS=true is not set');
    if (problems.length) throw new SafeScriptError(`${scriptName}: refusing to run: ${problems.join('; ')}`);
  }

  const apply = argv.includes('--apply');
  log(`[${scriptName}] target host: ${target.hosts.join(',')}  database: ${target.database || '(none)'}  mode: ${apply ? 'APPLY (writes)' : 'dry run (writes nothing)'}`);
  return { host: target.hosts.join(','), database: target.database, local, apply, dryRun: !apply };
}

module.exports = { assertSafeToRun, parseMongoUri, isLocalTarget, SafeScriptError };

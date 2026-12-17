// Startup checks for the environment. Required first thing in server.js, right after dotenv.
// Messages name the variable and never print its value.

// The placeholder shipped in .env.example. A server running with it would have a publicly known signing key.
const JWT_PLACEHOLDER = 'your-super-secret-jwt-key-change-in-production';
const MIN_JWT_SECRET_LENGTH = 32;
const MIN_TRELLO_SECRET_LENGTH = 32;

function validateEnv(env = process.env) {
  if (env.NODE_ENV !== 'production') return [];
  const problems = [];
  if (!env.MONGODB_URI) problems.push('MONGODB_URI is missing');
  if (!env.JWT_SECRET) problems.push('JWT_SECRET is missing');
  else if (env.JWT_SECRET.length < MIN_JWT_SECRET_LENGTH) problems.push(`JWT_SECRET is shorter than ${MIN_JWT_SECRET_LENGTH} characters`);
  else if (env.JWT_SECRET === JWT_PLACEHOLDER) problems.push('JWT_SECRET is still the placeholder from .env.example');
  if (!env.FRONTEND_URL) problems.push('FRONTEND_URL is missing');
  // The MCP door has its own signing secret. Only checked when the door is switched on.
  if (env.MCP_ENABLED === 'true') {
    if (!env.MCP_JWT_SECRET) problems.push('MCP_JWT_SECRET is missing while MCP_ENABLED=true');
    else if (env.MCP_JWT_SECRET.length < MIN_JWT_SECRET_LENGTH) problems.push(`MCP_JWT_SECRET is shorter than ${MIN_JWT_SECRET_LENGTH} characters`);
    else if (env.MCP_JWT_SECRET === env.JWT_SECRET) problems.push('MCP_JWT_SECRET must differ from JWT_SECRET');
  }
  // Trello sync. Only checked when it is switched on.
  if (env.TRELLO_SYNC_ENABLED === 'true') {
    for (const name of ['TRELLO_API_KEY', 'TRELLO_API_TOKEN', 'TRELLO_API_SECRET', 'TRELLO_WEBHOOK_URL']) {
      if (!env[name]) problems.push(`${name} is missing while TRELLO_SYNC_ENABLED=true`);
    }
    for (const name of ['TRELLO_API_TOKEN', 'TRELLO_API_SECRET']) {
      if (env[name] && env[name].length < MIN_TRELLO_SECRET_LENGTH) problems.push(`${name} is shorter than ${MIN_TRELLO_SECRET_LENGTH} characters`);
    }
  }
  return problems;
}

function assertEnv(env = process.env) {
  const problems = validateEnv(env);
  if (problems.length) {
    throw new Error(`Refusing to start in production:\n  - ${problems.join('\n  - ')}`);
  }
}

module.exports = { validateEnv, assertEnv, JWT_PLACEHOLDER, MIN_JWT_SECRET_LENGTH };

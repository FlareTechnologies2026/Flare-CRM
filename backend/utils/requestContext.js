// Carries "this request came through the MCP door" to code that has no access to req (AuditLog.log).
const { AsyncLocalStorage } = require('async_hooks');
const storage = new AsyncLocalStorage();
module.exports = {
  run: (ctx, fn) => storage.run(ctx, fn),
  get: () => storage.getStore() || null
};

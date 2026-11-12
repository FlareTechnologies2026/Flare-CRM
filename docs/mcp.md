# MCP access (operations and change record)

The MCP door lets an assistant work in the CRM **as one person**, through `/api/mcp/v1`. It reuses the CRM's own routers,
validation and permission checks, so a key can never do more than the person could do in the CRM itself.

## What is and is not reachable
* Reachable (no deletes anywhere): leads, clients (not credential folders), boards/lists/cards, dashboard, investors,
  agreements (create, read, preview), lead PDF uploads, reports and CSV export of leads, clients, cards, boards.
* Never reachable: users, roles, settings, audit logs, client credentials, broadcasts, every DELETE, agreement void and
  PDF download, bulk lead import, board membership changes, expenses, leaves, KPIs, calendar, team.
* The list is `backend/mcp/allowlist.js` (deny by default). `GET /api/mcp/v1/contract` returns it.
* Effective rights = allowlist AND the key's scopes AND the person's own permissions AND existing record rules (a lead can
  only be changed by its owner).

## How it is secured
* Per-person keys (`flr_mcp_<8 hex>_<43 chars>`), shown once, only a SHA-256 hash stored, expiry at most 90 days, revocable.
* A key is exchanged at `POST /api/mcp/v1/auth/token` for a 15-minute token signed with **`MCP_JWT_SECRET`** (a different
  secret from `JWT_SECRET`), so neither kind of token works on the other door. No refresh token.
* Every request re-checks the key, the person (active, not superadmin) and the allowlist/scopes.
* Superadmin accounts can never hold or use a key.
* Limits per key: 120 reads and 30 writes a minute; lists capped at 50 rows; CSV export capped at 256 KB (header `X-MCP-Truncated`).
* Every request, including refusals, is recorded in `McpAuditLog` (method, path without query, status, reason; no bodies, keys or
  tokens). Where an existing controller writes a normal audit entry (not every edit does), that entry is marked `metadata.via = "mcp"`; `McpAuditLog` is the complete record.
* Kill switch: the door answers 503 unless `MCP_ENABLED=true` and `MCP_JWT_SECRET` is set.

## Environment variables (names only)
`MCP_ENABLED`, `MCP_JWT_SECRET` (32+ characters, different from `JWT_SECRET`), optional `MCP_TOKEN_TTL_SEC`,
`MCP_READS_PER_MIN`, `MCP_WRITES_PER_MIN`, `MCP_TOKEN_RATE_PER_HOUR`. In production the server refuses to start if the door is on
and the secret is missing, short or equal to `JWT_SECRET`.

## Day-to-day
* Issue / revoke keys: Settings -> MCP Access (superadmin only).
* Emergency stop: set `MCP_ENABLED=false` and redeploy, or revoke the key.
* Person leaves: deactivate the user (all their keys stop working at once) and revoke their keys.

## Change record
New: `utils/mcpKeys.js`, `utils/requestContext.js`, `mcp/{allowlist,limits,index}.js`, `models/McpCredential.js`,
`models/McpAuditLog.js`, `controllers/mcpCredentialController.js`, `validators/mcp.js`, `tests/mcp.pure.test.js`,
`tests/mcp.http.test.js`, this file.
Small additions to existing files: `middleware/auth.js` (`protect` accepts an already MCP-authenticated request),
`models/AuditLog.js` (marks MCP writes), `config/env.js` (MCP secret check), `server.js` (one mount),
`routes/admin.js` (key management routes), `package.json` (test list), `.env.example`, frontend `Settings.js` and `api.js`.
No permission names, existing schemas, collections or response shapes were changed.

## First superadmin on an empty staging database
A fresh staging database has no users, so nobody can log in to open Settings -> MCP Access. `backend/dangerous-scripts/create-staging-superadmin.js`
(`npm run bootstrap:staging-admin`) creates exactly one superadmin user (through the `User` model, so the password is hashed normally) and
writes to no other collection. A person runs it once, locally; no agent runs it.

Guards, checked in this order: it refuses `NODE_ENV=production` and a missing `MONGODB_URI` (`assertSafeToRun`); the database name in
`MONGODB_URI` must contain the word `staging`; `STAGING_ADMIN_EMAIL` must be a valid email; it does nothing without `--apply`; the password is
typed into a hidden prompt twice (12+ characters; never read from argv or env, never printed); after connecting it refuses if any
superadmin, or any user with that email, already exists. It prints only the email and database name.

Run it in a terminal used only for this, with the values set in the shell session and never written to a file in the repo:

```powershell
cd backend
$env:MONGODB_URI = '<staging connection string>'
$env:STAGING_ADMIN_EMAIL = 'you@example.com'
npm run bootstrap:staging-admin             # dry run: prints host and database, writes nothing
npm run bootstrap:staging-admin -- --apply  # asks for the password twice, creates the user
```
Then close the terminal.

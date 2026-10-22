<!-- SAFETY-RULES:START -->
# Flare CRM: rules for AI agents

These rules exist because on 14 Oct 2026 an agent ran a seed script that wiped the production database. They apply to every agent and every task. If a task seems to need breaking one, stop and ask the user. Do not work around a rule.

## 1. Data safety
- **Never run, import or `require()` any file in `backend/seeds/`, `backend/scripts/`, `backend/dangerous-scripts/` or `backend/jobs/`.** This covers `node file.js`, `node -e "require(...)"`, and every `npm run seed|migrate|cleanup|backfill|job` command. To check syntax use `node --check <file>`.
- **Never connect to a remote database.** Only `localhost`, `127.0.0.1` or the in-memory test server (`mongodb-memory-server`). Never use `mongosh`, `mongodump` or `mongorestore`. Run `unset MONGODB_URI` before running anything. Tests must fail if the URI is not local.
- **Never read, print, copy or log `.env` files or environment variable values.** Read only `backend/.env.example`. Never put secrets, tokens, passwords, hashes or connection strings in code, comments, commit messages, logs or replies.
- **Never delete data, drop collections, write migrations or run bulk updates** without the user's explicit approval, a verified backup and a dry run first.
- **Data enters production only through the app's normal create and edit flows** (the UI, the API, the CSV import screens). Never write to the database directly with scripts unless the user approves that specific one-time script.

## 2. Scripts and modules
- Importing a file must never have side effects: no database connection, no writes or deletes, no network calls, no `dotenv` loading in library code.
- A script that touches the database must: live in `backend/dangerous-scripts/` (the GitHub Actions runners in `backend/scripts/cron/` are the only exception and must stay non-destructive); run only under `if (require.main === module)`; call `assertSafeToRun()` from `backend/utils/safeScript.js`; default to a dry run and need `--apply` to write; refuse non-local hosts and `NODE_ENV=production`.
- No fallback database URIs and no hardcoded passwords or secrets anywhere.

## 3. Git
- **Do not create a new branch without asking first.** Work on the branch that is currently checked out.
- A feature branch may be created **only after the user approves it, and only for a change of more than ~500 lines of code**.
- For anything smaller, no feature branch is needed: make the change on the current branch.
- **Never commit or push unless the user asks you to.** Also never merge, tag, force-push, rewrite history or open a pull request unless the user asks.
- Before staging, check that no `.env`, backup, archive, CSV export, upload or customer data is included. Never use `git add -A` blindly.
- Keep changes small and reviewable. The senior engineer reviews every change before it is merged.

## 4. Security conventions for code
- Every route that accepts input uses a Joi `validate(...)` schema with `stripUnknown`, and every route has authentication and permission middleware. The only unauthenticated routes are health, login, provider webhooks and secret-protected cron endpoints.
- No debug, temporary or "TEMP" endpoints, and nothing that echoes environment values or configuration.
- Never serve user data from an unauthenticated static route.
- Compare secrets with `crypto.timingSafeEqual`. Pin the JWT algorithm. Never log secrets, tokens or personal data. In production return generic errors with no stack traces.
- Environment variables are validated at startup. A missing, short or placeholder secret must stop the server in production.
- Never disable or loosen security middleware (helmet, CORS, rate limiters, validation, permission checks) to make something work.
- Do not add, remove or upgrade dependencies without approval. No major-version upgrades.
- Do not change the schema, field or collection names, permission names or API response shapes in a way that affects existing data without approval.

## 5. Cleanup
- Remove dead code only after listing it with evidence and getting the user's approval. Do not leave commented-out code, TEMP or debug code, or stray files (prompts, notes, exports, backups) in the repository.
- Never commit customer data, uploads, CSV exports, database dumps or archives.

## 6. When unsure
Stop and ask. A question costs one minute. A wrong command against the database can cost days.
<!-- SAFETY-RULES:END -->

## Claude Code specifics
- Use `node --check` for syntax checks. Never use `node -e "require(...)"` on a backend file.
- Hard limits are also enforced in `.claude/settings.json` (deny rules for `.env` files and data-changing commands). Do not edit that file to remove a deny rule.
- `AGENTS.md` holds the same safety rules. If the two ever differ, follow the stricter one and tell the user.

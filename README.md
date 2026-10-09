# Flare CRM

This repository contains:
- frontend/: React CRM frontend
- backend/: Node.js API and database models

## Setup
1. Frontend
   - cd frontend
   - npm install
   - npm start

2. Backend
   - cd backend
   - npm install
   - npm run dev

## Broadcasts (bulk email to leads)

Sidebar → **Broadcasts**. Write one email and send it to every active lead (not archived, any stage), now or at a scheduled time, via Resend. `{{first_name}}` personalises subject, preview and body ("there" if a lead has no first name).

- Statuses: draft → scheduled → sending → sent (shown "Done") / failed. Sent/sending broadcasts are immutable; Retry re-sends only recipients who haven't received it.
- Permissions (not granted by default; superadmin has all): `broadcasts.view/create/edit/delete/send`. `send` also covers scheduling, editing a scheduled broadcast, Broadcast now and Retry.
- Audience lives in one function: `resolveAudience()` in `backend/services/broadcasts.js`.
- Tests: `cd backend && npm test` (in-memory MongoDB, fake sender).

### One-time setup
1. **Resend**: the sender domain (`FROM_EMAIL`) must be verified in Resend (SPF/DKIM). `RESEND_API_KEY` must be set on the server.
2. **Server env (Railway)**: `CRON_SECRET` (16+ random chars; scheduler is disabled without it). Optional: `RESEND_FROM_EMAIL` / `RESEND_FROM_NAME` (default to `FROM_EMAIL` / `FROM_NAME`), `APP_URL` (https origin, used for the logo in emails; defaults to the first `FRONTEND_URL`).
3. **GitHub repo secrets** for `.github/workflows/broadcast-scheduler.yml` (runs every 5 min): `APP_URL` (stable production URL) and `CRON_SECRET` (same value as the server). Run the workflow once via *Actions → Run workflow* and check it goes green.
4. Restart the backend once so Mongoose creates the new indexes (the unique `{broadcast, email}` index is the duplicate-send guard).
5. Grant `broadcasts.*` to the right users in User Management.
6. Check your Resend plan limits before a big send, and try a small test audience first.

Scheduled sends go out at the first scheduler tick at/after their time (up to ~5 min late). Broadcasts with attachments send one email per recipient (~150 per tick), so large lists take several ticks.

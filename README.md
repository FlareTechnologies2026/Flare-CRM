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

### Sender, recipients and Investors
- **Sender:** each broadcast is sent from one of three approved addresses (`ceo@`, `marketing@`, `finance@flaretechnologies.in`), defined in `backend/utils/broadcastSenders.js` and enforced on the server when saving, scheduling, sending and again at delivery. `flaretechnologies.in` must be verified in Resend, or sends fail with a clear error.
- **Recipients:** up to 10 manual addresses, plus any number of selected Leads and Investors. Everything is resolved server-side by `services/broadcastRecipients.js` into one list de-duplicated by trimmed, lower-cased address, so nobody is emailed twice. The list is frozen when sending starts (so records archived or edited after scheduling are handled); the unique `{broadcast, email}` index guarantees one delivery per address even across retries and overlapping scheduler runs.
- **Leads and Investors:** one page, two tabs. Investors are their own collection (`Investor`), use the existing `leads.*` permissions, and never appear in pipeline, dashboard or report numbers. Both Leads and Investors have an independent `entityType` (`individual` | `company`); records created before this existed are individuals.

### Lead categories and email activity
- **Lead Category** (`custom_development` | `general_marketing`) is required whenever a lead is created in the CRM (form, CSV import, API) and validated on the server; it can be changed but never cleared. Leads without one ("Needs categorization": pre-existing leads and leads from the public website contact form) are kept, flagged, and are **not** included in category-based "Select all" in Broadcasts; assign them from Leads → Needs categorization → select → Assign category. Run `cd backend && npm run migrate:lead-categories` once after deploying: it builds the new indexes and reports how many leads need a category (it never assigns one).
- **Email Activity** appears on every Lead and Investor and is built from the per-recipient delivery records broadcasts already write, so there is no second copy to drift. **Sent** = accepted by Resend. **Delivered / Delayed / Bounced / Marked as spam** appear only when Resend confirms them through `POST /api/webhooks/resend` (Svix-signed). To enable: in Resend → Webhooks add `https://<backend>/api/webhooks/resend` with events `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, and set `RESEND_WEBHOOK_SECRET`. Open/click tracking is not enabled, so those are never shown.

### Calendar (meetings with video links)
Sidebar → **Calendar**. A month grid with each day's meetings below it; **Add event** creates a meeting, can generate a Jitsi Meet video link before saving (a link is also added automatically on save), and emails every participant a calendar invite (`.ics`) so it lands in their own calendar app (no Google/Outlook connection needed). **Cancel meeting** removes it from the calendar and sends a cancellation that calendar apps apply automatically. A meeting is also logged on the timeline of any Lead / Investor / Client it involves.
- **Permissions:** `calendar.view` (see the calendar; everyone with it sees every meeting), `calendar.create` (add events), `calendar.delete` (cancel). `calendar.edit` exists for the later rescheduling feature. Grant them in User Management.
- **Setup:** nothing to configure for video: links are `https://meet.jit.si/<random-room>` (no account, API key or billing; the room exists while people are in it). If you have meetings saved before the Daily.co → Jitsi switch, run `node scripts/migrate-daily-to-meeting-link.js` once. Invites are sent from the same Resend sender as other CRM emails.
- Participants: team members, Leads, Investors, Client contacts (archived records are never offered) and manual guests; CRM participants' emails are always read from the database. **Edit** (calendar.edit) changes the title, time, participants or link of a meeting that hasn't ended: everyone invited gets an updated invitation for the same calendar event (same UID, higher sequence number, so it moves instead of duplicating), people removed get a cancellation, people added get an invitation. A change that only adds or removes participants doesn't re-email everyone else.

### KPIs
Sidebar → **KPIs**. Managers define KPIs per **job role**; every active employee with that role owns them automatically, with their own target. Each KPI is measured **automatically** from CRM data or **manually** by its owner, and results are kept per reporting period with trustworthy history. The page answers three questions: what am I expected to achieve, how am I performing, and what needs my attention. There are no composite scores, leaderboards or rankings.
- **Job role** is a new field on each user (Project Manager, Social Media Manager, Graphic Designer, Performance Marketer, Web Developer, SDE, Influencer Marketing), set in User Management or Team. It is independent of the access level (Super Admin / Admin / FTE / Intern). No KPIs are pre-defined: create them in the **Library** tab.
- **Tabs:** *My KPIs* (everyone), *Team* (`kpis.view_all`), *Library* (`kpis.manage`). Each KPI has a detail page with history, the records behind an automatic number, and the update log for a manual one. Employee dashboards show a small "My KPIs" card.
- **Permissions:** everyone sees and updates their own KPIs. `kpis.view_all` reads everyone's results. `kpis.manage` creates, edits and archives KPIs, assigns people, changes targets and can enter or correct any manual value in any period. **Existing admins do not get these automatically:** a superadmin grants them in User Management (or uses "Reset permissions" to re-apply the Admin defaults, which now include both).
- **Concepts:** a *definition* (what is measured, per role) → an *assignment* (a person owns it, with a target) → a *period result* (one per period: target snapshot, actual, status and, for manual KPIs, every entry with who/when/note). Once a KPI has results, how it is measured (source, metric, unit, direction, build-up, frequency, role) is locked: archive it and create a new one. Archiving ends the assignments and keeps all history.
- **Automatic metrics** (the catalogue in `backend/services/kpi/metrics.js`): cards completed, on-time completion rate, overdue open cards, projects completed as project manager, average deadline health of managed projects, and leads created (optionally one lead source; a *team outcome*, the same number for every owner). Card-based metrics read a ledger (`CardCompletion`) written the moment a card becomes Done, because Done cards are deleted after 10 days. Every assignee of a card gets full credit.
- **Periods** are in **IST (UTC+05:30)**: weeks start Monday 00:00, months on the 1st, quarters follow the Indian financial year (Q1 Apr-Jun). Intervals are half-open `[start, end)`. An open period is calculated live; a closed one is frozen, with the target that applied. A KPI assigned mid-period is marked *partial* and paced from its start, with no automatic pro-rating of the target.
- **Status** comes only from the server (`backend/services/kpi/status.js`), as icon + text + colour, with a one-sentence explanation: *achieved / on track / at risk / partially met / off track / missed*, plus neutral *too early*, *no data yet*, *not reported* and *tracking only*. A KPI that builds up over the period is judged against where it should be by today. Tunable constants: `TOO_EARLY_FRACTION = 0.25` (not judged until a quarter of the period has passed), `STALE_DAYS = 7` (a manual build-up KPI not updated for a week shows a Stale flag; monthly/quarterly only), `LATE_ENTRY_GRACE_DAYS = 7` (the owner can still enter a value for the period that just ended), default tolerance 10% (per KPI, under Advanced). These are starting points: review them after a month of use.
- **Setup / go-live:** (1) deploy, then **restart the backend once** so the new indexes build; (2) run `npm run backfill:kpi-sources` in `backend/` once (idempotent) to record Done cards that still exist and set the completion date of completed projects; (3) a superadmin grants `kpis.view_all` / `kpis.manage`; (4) set each person's **job role**; (5) enable the **KPI period close** workflow (`.github/workflows/kpi-period-close.yml`, daily 00:30 IST, calls `GET /api/cron/kpis` with the same `APP_URL` and `CRON_SECRET` secrets as the broadcast scheduler; run it once manually via *Run workflow* to check); (6) define the first KPIs per role in the Library tab. Until the daily job runs, results are still created on demand when someone opens the page.
- Side effects: completing a project now sets `Project.actualEndDate` (and restarting it clears it), so the dashboard's "completed this month" figure starts showing real numbers.

### Quotes & Invoices (disconnected)
Both modules are switched off: their pages, controllers, routes, models and email/PDF code are still in the repository, but the quote/invoice APIs are not mounted (404), nothing reads or writes their collections, and the UI has no Quotes/Invoices navigation, routes, dashboard revenue figures, revenue reports, settings or permission toggles. Existing quote/invoice data is untouched. To re-enable, set `ENABLE_BILLING=true` on the server and build the frontend with `VITE_ENABLE_BILLING=true`.

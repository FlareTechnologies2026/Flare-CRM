# Boards overhaul: Phase 1 plan

Branch: `feature/boards-overhaul` (approved). Baseline before any change: backend `npm test` 200/200 pass, frontend `npm run build` succeeds (existing chunk-size warning only). Nothing has been committed.

## 1. Investigations settled

| Item | Finding | Consequence |
|---|---|---|
| MongoDB replica set | No `startSession` / `withTransaction` anywhere; tests use standalone memory server. Production topology not visible from the repo. | Design avoids multi-document transactions (single-document atomic card moves, idempotent side effects). Confirm production topology only if you want transactions later. |
| `FRONTEND_URL` shape | `contact.js` builds `${FRONTEND_URL}/admin/leads/...`; `emailService.js` builds `${FRONTEND_URL}/leads/...` and `/projects/...` (no `/admin`). Inconsistent today. | **Needs your answer (Q1).** I will build board links the same way as the existing card email unless you say otherwise, and the `/projects/:id` redirect keeps old links working. |
| Attachments storage | `/uploads` is local disk; Railway disk is ephemeral. | D5 stands: links only now. |
| Dashboard time zone | KPI periods are IST; dashboard has no explicit zone. | "Completed this month" uses the IST month, matching KPIs. |
| Drag-and-drop library | `@dnd-kit/core@6.3.1`, `@dnd-kit/sortable@10.0.0`, `@dnd-kit/utilities@3.2.2`; peers `react >=16.8`, fine for React 18. `@floating-ui/react` already installed. | Use dnd-kit, pinned exactly. |
| Global search | None found in `Header.js`. | Board-level filter only (as the brief says). |

## 2. Dependency audit: additions to the brief's §9.2 inventory

A repo-wide search for `project`, `deadlineHealth`, `HealthIndicator` found these files that the brief's inventory does not list or only mentions in passing. Each needs a look in Phase 5.

| Location | What it does | Class | Planned action |
|---|---|---|---|
| `backend/controllers/analyticsReportController.js` | Analytics reports | Shared-adapt | Read for project joins; adapt to boards. |
| `backend/controllers/invoiceController.js`, `models/Invoice.js`, `frontend/pages/InvoiceCreate.js`, `InvoiceDetails.js` | Invoice → project ref (billing disabled) | Leave | Dormant; document as legacy. UI text mentioning "project" reviewed. |
| `backend/services/meetings.js`, `validators/calendar.js`, `frontend/components/calendar/MeetingModal.js` | `Meeting.project` | Migrate | Add `Meeting.board`; validators accept both. |
| `backend/models/JobRole.js`, `services/jobRoles.js`, `tests/jobRoles.test.js`, `frontend/context/JobRolesContext.js`, `ManageJobRolesModal.js` | `project_manager` job role | Keep (brief §3.9) | No change. |
| `backend/models/Service.js`, `Quote.js`, `Client.js` | Billing vocabulary / counters | Keep / adapt | Per brief. |
| `backend/utils/featureFlags.js`, `frontend/config/features.js` | Feature flags mentioning projects | Investigate | Check for a projects flag when removing UI. |
| `frontend/pages/Reports.js`, `Settings.js`, `QuoteCreate.js`, `Clients.js` | UI text and links | Shared-adapt | Update wording and links; `Clients.js` column per brief. |
| `backend/scripts/migrate-role-to-access-level.js` | Historical one-off | Keep | No change. |
| `backend/tests/billing-disabled.test.js`, `analytics.kpi.test.js` | Mention projects | Shared-adapt | Keep green; update where they build projects. |

Everything else in the brief's §9.2 table is confirmed as listed. I will turn the full table into `docs/boards-dependency-audit.md` as the work proceeds.

## 3. Architecture (as in the brief, no deviations)

- Models: `Board`, `BoardList`, `CardComment`, `CardActivity`; `Card` modified in place (same `_id`s); `CardCompletion` gains `board`; `Meeting` gains `board`; `AuditLog.entity` adds `board`, `card`.
- Services: `backend/services/boards/{access,positions,queries,activity,cards}.js`. One shared "open card" definition in `queries.js`.
- Ordering: fractional positions; moves take `beforeId`/`afterId`; rebalance below a 1e-6 gap.
- Routes (§10.8): `/api/boards`, `/api/lists`, `/api/cards`; `/api/projects*` returns 410 Gone.
- Permissions: `boards.view|create|edit|delete` in the five code lists plus migrated onto users and roles.
- Frontend: `/boards`, `/boards/:boardId`, `/boards/:boardId/cards/:cardId`, legacy redirects, dnd-kit with optimistic update and rollback, Move dialogs as the non-drag path.
- Migration: `scripts/migrate-projects-to-boards.js` (dry run by default, `--apply`, `--rollback`, idempotent). Cleanup script is separate and not run by me.

## 4. Order of work

Phase 2 data model + migration + tests, then 3 boards API/UI, 4 cards, 5 CRM integration and removals, 6 testing, 7 report. Each phase ends with `npm test` and a frontend build.

## 5. Decisions

Defaults proposed in the brief (D1 to D10) are all reasonable for this codebase and I recommend accepting them as written. The ones with real consequences:

- **D1** auto-archive instead of hard-delete after 10 days (changes the existing cron job behaviour).
- **D2** completed cards can be reopened.
- **D3** every user with `boards.view` sees every board.
- **D6** two existing KPI metrics are retired; any KPI definitions using them must be archived before go-live.
- **D7** `/api/projects*` returns 410, which will break the external MCP servers until they are updated.

Minor items from the brief that also need an answer: the card rule "at least one assignee" is dropped (§5.3); board delete is superadmin-only (§10.4); `quoteController.convertToProject` creates a Board instead of being removed.

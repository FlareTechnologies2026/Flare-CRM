# Boards overhaul: final report

Branch `feature/boards-overhaul` (approved). **Nothing is committed or pushed.** No production data, production MCP tool or real database was touched; all runtime testing used in-memory MongoDB and a local seeded stack with email stubbed out.

## 1. What changed

**Backend**
- New models: `Board`, `BoardList`, `CardComment`, `CardActivity`. `Card` redesigned in place (same `_id`s; legacy `project` / `status` / `fileLink` kept optional until cleanup). `CardCompletion` gained `board`. `Meeting.board`, `Quote.convertedToBoard`, `User.starredBoards`, `AuditLog` entities `board` / `card`.
- New services in `services/boards/`: `access` (board roles and permissions), `positions` (fractional ordering), `queries` (the single "open card" definition), `activity`, `cards`, `comments`, `recurrence`.
- New API: `/api/boards`, `/api/lists`, `/api/cards` (controllers, `routes/boards.js`, Joi `validators/boards.js`). `/api/projects*` now answers **410 Gone**.
- Permissions `boards.view|create|edit|delete` in all five code lists and the access-level defaults.
- KPIs: `projects_completed_as_pm` and `pm_projects_avg_health` retired; `cards_overdue_open` and the analytics (Team, Delivery) read boards. Dashboard, admin stats, CSV exports, assignment email and the recurrence rule moved to boards.
- Daily job now **archives** completed cards after 10 days instead of deleting them.
- Scripts: `migrate-projects-to-boards.js` (dry run / apply / rollback), `cleanup-legacy-projects.js`; `backfill-kpi-sources.js` adapted; `cleanup-project-fields.js` removed. Seeds create boards.
- Removed: `projectController`, `routes/projects`, `projectNaming`, `deadlineHealth`, the project-based reports, allocation and project endpoints.

**Frontend**
- New: `/boards` (home), `/boards/:id`, `/boards/:id/cards/:cardId`, legacy redirects, `components/boards/*` (card tile, list column, card modal, filter, move / members / labels / archived / settings dialogs), `@dnd-kit` (exact versions 6.3.1 / 10.0.0 / 3.2.2).
- Changed: Sidebar, App routes, Dashboard, Clients, Client details, Team, Team member, Reports (Delivery, Exports), KPI detail, Badge, API client, invoice form.
- Removed: Projects pages and the Project Health indicator.

**Docs:** README (Boards section, migration runbook, KPI and Team updates), `boards-implementation-plan.md`, `boards-dependency-audit.md`, `boards-api-migration-for-mcp.md`, this report.

## 2. Decisions

D1 to D10 and the three minor decisions (unassigned cards allowed, board delete superadmin-only, quote conversion creates a board) were **accepted as the brief recommended**, answered by the user in chat. Email links follow the existing card email (`FRONTEND_URL/boards/...`, no `/admin`); the `/projects/:id` redirect keeps old links working.

## 3. Dependency audit

See `docs/boards-dependency-audit.md` (every row has an outcome).

## 4. Migration

Tested on a realistic fixture (`tests/boards.migration.test.js`, 7 tests): projects in every status, an inactive project, an orphan card, a Done card without a completion time, a non-member assignee, a file link, users and roles with `projects.*`, a KPI on a retired metric, a meeting with a project.
- **Dry run** writes nothing and reports; **apply** refuses while a retired-metric KPI is active (override flag); **re-run** is a no-op; **rollback** restores the pre-migration state and can be re-applied; rollback **refuses** once new data exists; **cleanup** refuses while a card has no board and never drops `projects`.
- **Production runbook:** README → "Migrating existing projects to boards". Order: archive the two retired-metric KPIs → `mongodump` → dry run and review → deploy → `--apply` immediately → restart once → verify.
- **Not done:** the migration has not been run against a copy of production data (none was provided). Run the dry run on a staging copy first.

## 5. Tests

- `cd backend && npm test`: **250 tests, all passing** (baseline was 200). New suites: positions (9), access (9), cards (15), lists / comments / routes (8), jobs (3), migration (7).
- `cd frontend && npm run build`: succeeds (the existing large-chunk warning remains).
- A static undefined-variable check (ESLint, run outside the repo) over the frontend found no undefined identifiers.
- Seeds verified against a throwaway database (2 boards, 6 lists, 8 cards).
- **Run in the browser against seeded data (desktop dark and light, 375 px mobile):** Boards home, board with lists and badges, card modal and deep link, mark complete (activity, lock banner), pointer drag between lists (persisted), a drop into a due-date list opening the prompt then saving with 23:59 local, the add-card composer, the Move dialog, `q` / `x` / `?` shortcuts, Dashboard, Team, Team member, Delivery report, Client details. Two real bugs were found this way and fixed (card modal stuck loading under StrictMode; ClientDetails missing an import), plus two interaction fixes (list under the pointer wins on drop; the due-date prompt no longer closes itself from the drop click).

## 6. Acceptance criteria

| Area | Status |
|---|---|
| "Projects" gone from the UI (exceptions aside) | Met (search clean; exceptions are the legacy redirect, retired-metric labels, job role, billing vocabulary) |
| Boards and lists: create, rename, configure, archive, restore, delete, persist | Met (API tests; create, rename and drag checked in the browser) |
| Legacy URLs land on the right board | Met by test (`by-legacy-project`) and route; browser check of a migrated id not possible without migrated data |
| Card front and modal per brief | Met |
| Drag and drop within and across lists; Move dialog | Pointer drag and Move dialog met. **Keyboard dragging (Space, arrow keys) was not confirmed**: pick-up and drop announce correctly, but the arrow-key move did not register in my test (this may be the test tool's key events rather than the app). The Move dialog is the verified non-drag path. Needs a human keyboard check. |
| Completion, reopen, recurrence, due-date rule, assignment emails | Met (tests) |
| A failed save or move rolls back and never loses typed text | Met in code (optimistic update with snapshot, text kept on failure); failure injection (stopping the backend mid-drag) **not performed** |
| Project Health, naming, lifecycle, allocation, time, budget UI, project KPIs gone | Met (project KPIs retired, past results kept) |
| KPIs, Team, Delivery, dashboards, exports work on boards | Met (tests, browser) |
| Every permission enforced server-side and tested | Met (`boards.access.test.js`) |
| Dry run, apply, idempotency, rollback tested | Met (fixture); not run on real data |
| `npm test` and `npm run build` pass | Met |
| README accurate | Met |

## 7. Known limitations and future work

Card links only (file upload later, D5); no @mentions or comment notifications; no due-date reminders; no cross-board card search; no real-time sync (refresh on focus); plain-text descriptions; private boards; an optional "cards completed on a board" KPI (not built); dragging is disabled while a filter is on (Move still works); list virtualisation was not added (a 500-card board was not load-tested); the cleanup script and removal of `projects.*` from code still to run after sign-off; the frontend has no automated tests (none existed).

## 8. External follow-ups

1. **MCP servers** (`flare-crm`, `flare-crm-prod`) must be updated: `docs/boards-api-migration-for-mcp.md`. Until then their project calls get 410.
2. **GitHub workflow rename:** `cron-expire-done-cards.yml` is now `cron-archive-done-cards.yml` (same secret `MONGODB_URI`); run it once manually via *Run workflow*. Optional env `DONE_CARD_ARCHIVE_DAYS`.
3. README setup steps (migration, restart once for indexes).
4. Before go-live, archive any KPI that uses a retired metric.

# Boards overhaul: dependency audit (final)

Classification: **Obsolete** (removed), **Card-specific keep** (kept, adapted), **Shared-adapt** (shared code changed to read boards), **Redesign**. Every row was verified by the repository-wide search for `project`, `deadlineHealth`, `HealthIndicator` and `/projects`, and by the test suite (249 backend tests) and a frontend build; screens marked *browser* were also opened in a running app against seeded data.

| Location | What it did | Class | Outcome | Verified by |
|---|---|---|---|---|
| `models/Project.js` | Project entity | Obsolete | Kept **only** for the migration and cleanup scripts (`// LEGACY`). No runtime import outside `models/index.js`, `scripts/migrate-*`. Collection untouched. | migration tests |
| `routes/projects.js`, `controllers/projectController.js` | Project and card API | Obsolete + card logic kept | Deleted. Card logic (eligibility, recurrence, ledger, notifications) moved to `services/boards/cards.js`. `/api/projects*` returns 410 (`routes/projectsGone.js`). | `boards.lists.test.js` |
| `utils/projectNaming.js` | Client-Motive names and codes | Obsolete | Deleted | build |
| `utils/deadlineHealth.js`, `components/common/HealthIndicator.js` | Project Health | Obsolete | Deleted with every consumer | grep, build |
| Card creation health gate | Business rule | Obsolete | Removed | `boards.cards.test.js` (create works regardless of overdue cards) |
| `models/Card.js` | Card | Card-specific keep | Redesigned in place (same `_id`s); `project`, `status`, `fileLink` kept optional until the cleanup script | migration tests |
| `models/CardCompletion.js` | KPI ledger | Card-specific keep | Gained `board`; `record()` writes it; historical rows keep `project` | `kpi.*.test.js` |
| `jobs/expireDoneCards.js` + workflow + cron script + npm script | Hard-deleted Done cards after 10 days | Redesign (D1) | Now `archiveDoneCards` (auto-archive, restorable); workflow, script and npm script renamed | `boards.jobs.test.js` |
| `utils/notifications.js`, `emailService.cardAssigned` | Assignment email | Shared-adapt | Board and List rows; link `FRONTEND_URL/boards/:boardId/cards/:cardId`; HTML-escaped | `boards.cards.test.js` |
| `services/kpi/metrics.js` `cards_completed`, `cards_on_time_rate` | KPI | Card-specific keep | Unchanged logic; source rows show the board | `kpi.metrics.test.js` |
| `cards_overdue_open`, `overdueCards()` | KPI / analytics | Shared-adapt | Uses the shared open-card definition (`services/boards/queries.js`) | `kpi.metrics.test.js`, `boards.jobs.test.js` |
| `projects_completed_as_pm`, `pm_projects_avg_health` | KPIs | Obsolete | **Retired** (`retired: true`): hidden from the picker, rejected for new KPIs, compute throws a clear error, history preserved | `kpi.metrics.test.js` |
| `completionsByProject` | Delivery helper | Shared-adapt | `completionsByBoard` | `analytics.work.test.js` |
| `services/analytics/work.js` (`workContext`, `personWork`, `myProjectPeople`, `deliveryReport`, `involvementFilter`) | Team and Delivery data | Shared-adapt / Redesign | `activeBoards`; `boards[]` with counts; `myBoardPeople` (`my_boards`, alias `my_projects`); `byBoard` (+ "Unknown board"); `involvementFilter` removed | `analytics.work.test.js`, `analytics.routes.test.js`; *browser* |
| `dashboardController` (`getDashboard`, `getMyWork`, `getProjectHealth`, `getTeamUtilization`) | Dashboard | Redesign / Obsolete | `getCardStats`, board-based `getMyWork`; health and utilization endpoints removed (the Project Health widget, which always showed 0, is gone) | `billing-disabled.test.js`; *browser* |
| `adminController.getSystemStats` | Admin stats | Shared-adapt | `boards`, `cards.open` | `billing-disabled.test.js` |
| `reportController` projects export, `project-profitability`, `team-performance` | Reports | Redesign / Obsolete | `cards` and `boards` CSV exports; the two project-based endpoints removed | build |
| `userController.getUserProjects`, `getAvailableUsers`, allocation in `getUserAvailability` | Project lists, allocation | Obsolete | Removed (no page used them) | grep |
| `Client.projectsCount`, `activeProjectsCount` | Counters | Redesign | No longer maintained or read; fields left in the database | *browser* (Client details shows Boards) |
| `Meeting.project` | Optional link | Shared-adapt | `Meeting.board` added; validators and service accept both | `calendar.test.js` |
| `quoteController.convertToProject` | Quote to project (billing disabled) | Redesign (dormant) | `convertToBoard` creates a board; route `convert-to-board` | `billing-disabled.test.js` |
| `Invoice.project`, invoice UI project field | Dormant ref | Leave / adapt | Field kept in the model; the invoice form no longer offers a project | build |
| `AuditLog.entity` | enum | Shared-adapt | Added `board`, `card`; kept `project` for history | tests |
| `EmailTemplate.category 'project'`, Settings "Project Update" | Template vocabulary | Shared-adapt | UI label now "Board update"; stored key unchanged | build |
| Permissions: five code lists + roles collection | `projects.*` | Redesign | `boards.*` added to all five lists; defaults grant `boards.*`; migration copies onto users and roles; `projects.*` stays in the enums until the cleanup | `roles.test.js` |
| Frontend `Projects`, `ClientProjects`, `ProjectCreate`, `ProjectDetails` pages | Project UI | Obsolete | Deleted; replaced by `Boards`, `BoardView` and `components/boards/*` | build; *browser* |
| Dashboard, Team, TeamMember, ClientDetails, Clients, DeliveryReport, ExportsPanel, KpiDetail, KpiDefinitionModal, Badge, Sidebar, App routes, api client | Project links and wording | Shared-adapt | Boards wording and links; `/projects/...` redirects | build; *browser* |
| `seeds/index.js` | Seed data | Redesign | Seeds boards, lists, cards, labels, a checklist, recurrence, a comment | seed run against an in-memory database |
| `scripts/backfill-kpi-sources.js` | One-off | Shared-adapt | Ledger backfill only, writes `board`; the project end-date part removed | `kpi.service.test.js` |
| `scripts/cleanup-project-fields.js` | One-off | Obsolete | Deleted | n/a |
| Tests (`kpiFixtures`, 4 suites) | Fixtures | Redesign | `mkBoard`, `mkList`, `mkCard`; assertions updated | `npm test` |
| External MCP servers | AI tooling | Redesign (outside the repo) | See `boards-api-migration-for-mcp.md` | n/a |

## Not dependencies (left alone, per the brief)

Job role `project_manager`; `Client` engagement type `project`; `Service.priceUnit` and quote/invoice line-item unit `project`; the Calendar placeholder "Project kickoff"; `$project` in aggregation pipelines; `scripts/migrate-role-to-access-level.js`.

## Intentionally still mentioning "project"

`models/Project.js`, the migration and cleanup scripts, `routes/projectsGone.js`, `legacyProject` on `Board`, `Card.project`, `CardCompletion.project`, `Meeting.project`, `Invoice.project` and `Quote.convertedToProject` (all historical or dormant), the retired KPI metric keys, and the `projects.*` entries in the permission lists (removed by the cleanup step).

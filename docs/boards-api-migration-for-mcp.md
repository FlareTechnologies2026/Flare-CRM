# Boards API: what the MCP servers need to change

The `flare-crm` and `flare-crm-prod` MCP servers call `/api/projects/*`. **Their source is not in this repository**, so nothing here has been changed for them. Until they are updated, every `/api/projects*` call returns:

```
HTTP 410 Gone
{ "success": false, "code": "PROJECTS_REMOVED", "message": "Projects have been replaced by Boards. Use /api/boards, /api/lists and /api/cards instead.", "replacement": "/api/boards" }
```

Please share the MCP repository (or its tool definitions) so it can be updated in step with this release.

## What changed in behaviour

- **No projects.** There is no project code, naming rule, status lifecycle, priority, team allocation, time entry, budget or health score. Work lives on **boards**; a board has **lists**; cards sit in lists.
- **Status is a list.** A card's "status" is the list it is in. `todo` / `in_progress` / `done` became lists named To Do / In Progress / Done on migrated boards. A list can be flagged `completesCards` (moving a card in marks it complete) and `requireDueDate` (a card cannot enter without a due date).
- **Completion is separate from position.** A card is complete when `doneAt` is set. `POST /api/cards/:id/complete` and `/reopen` do this directly; moving a card into a completion list also completes it. Moving a card *out* of a completion list does not reopen it.
- **Unassigned cards are allowed.** The old "at least one assignee" rule is gone.
- **Assignees must be members of the board.** Adding someone to a board needs a board admin (or a global admin).
- **Permissions:** `projects.view|create|edit|delete` became `boards.view|create|edit|delete`. The migration copies each user's and role's `projects.*` keys to `boards.*`. A service account needs `boards.edit` **and** to be a member of the board (or be a global admin / superadmin) to change cards.
- **Archive before delete.** Cards, lists and boards are archived first. Permanent delete works only on archived items.
- **Completed cards are archived (not deleted) 10 days after completion.**

## Removed endpoints and their replacements

| Old | New |
|---|---|
| `GET /api/projects` | `GET /api/boards?search=&client=&scope=mine\|all&archived=0\|1` |
| `GET /api/projects/:id` | `GET /api/boards/:boardId` (board, lists, cards) |
| `POST /api/projects` | `POST /api/boards` `{ name, description?, client?, color?, lists? }` (default lists To Do / In Progress / Done) |
| `PUT /api/projects/:id` | `PUT /api/boards/:boardId` `{ name?, description?, client?, color? }` |
| `DELETE /api/projects/:id` | `POST /api/boards/:boardId/archive`, then `DELETE /api/boards/:boardId` (superadmin only) |
| `GET /api/projects/stats` | none. Use `GET /api/dashboard` (`cards`) or `GET /api/boards` (open / overdue counts per board) |
| `GET /api/projects/clients` | `GET /api/boards?client=<id>` |
| `GET /api/projects/:id/cards` | `GET /api/boards/:boardId` (`cards`, front fields) or `GET /api/cards/:cardId` (one card in full) |
| `POST /api/projects/:id/cards` | `POST /api/lists/:listId/cards` `{ title, description?, assignees?, labels?, startDate?, deadline?, links?, recurrence? }` |
| `PUT /api/projects/:id/cards/:cardId` | `PUT /api/cards/:cardId` `{ title?, description?, assignees?, labels?, startDate?, deadline?, recurrence?, expectedUpdatedAt? }` |
| `PUT .../cards/:cardId` with `status` | `POST /api/cards/:cardId/move` `{ listId, beforeCardId?, afterCardId?, deadline? }` and/or `POST /api/cards/:cardId/complete` / `/reopen` |
| `DELETE .../cards/:cardId` | `POST /api/cards/:cardId/archive`, then `DELETE /api/cards/:cardId` |
| `POST/PUT/DELETE /api/projects/:id/team` | `POST /api/boards/:boardId/members` `{ user, role? }`, `PUT/DELETE /api/boards/:boardId/members/:userId` |
| `POST /api/projects/:id/time-entries` | removed (no replacement) |
| `GET /api/users/:id/projects`, `GET /api/users/available` | removed (no replacement) |
| `GET /api/dashboard/project-health`, `/team-utilization` | removed |
| `GET /api/reports/project-profitability`, `/team-performance` | removed |
| `POST /api/quotes/:id/convert-to-project` | `POST /api/quotes/:id/convert-to-board` (dormant while billing is disabled) |
| `GET /api/reports/export/projects` | `GET /api/reports/export/boards` and `/export/cards` |

All endpoints return `{ success, data }`. Errors return `{ success: false, message }` (validation errors add `errors: [{ field, message }]`). Position is never sent as a number: use `beforeCardId` (the card that will sit directly above) and `afterCardId` (directly below); either may be omitted. Mutating card endpoints return the full updated card. A stale write returns **409**.

### Card shape (full)

```json
{
  "_id": "...", "board": "...", "list": "...", "position": 1024,
  "title": "...", "description": "...",
  "assignees": [{ "_id": "...", "firstName": "...", "lastName": "...", "email": "..." }],
  "labels": ["<board label id>"],
  "startDate": null, "deadline": "2026-10-30T18:29:00.000Z", "doneAt": null, "completedBy": null,
  "checklists": [{ "_id": "...", "title": "...", "items": [{ "_id": "...", "text": "...", "done": false }] }],
  "links": [{ "_id": "...", "url": "https://...", "title": "..." }],
  "recurrence": { "type": "none" }, "commentCount": 0, "archivedAt": null,
  "createdAt": "...", "updatedAt": "..."
}
```

Other card endpoints: `POST /api/cards/:id/checklists`, `.../checklists/:cid/items`, `POST /api/cards/:id/links`, `GET|POST /api/cards/:id/comments`.

## Suggested new tool set

| Tool | Endpoint |
|---|---|
| `list_boards` | `GET /api/boards` |
| `get_board` | `GET /api/boards/:boardId` |
| `create_board` | `POST /api/boards` |
| `list_board_cards` | `GET /api/boards/:boardId` (filter `cards` by `list`) |
| `create_card` | `POST /api/lists/:listId/cards` |
| `update_card` | `PUT /api/cards/:cardId` |
| `move_card` | `POST /api/cards/:cardId/move` |
| `complete_card` | `POST /api/cards/:cardId/complete` (and `/reopen`) |
| `archive_card` | `POST /api/cards/:cardId/archive` |

Notes for the tools: `create_card` needs a `listId`, so resolve it from `get_board` (list names are free text; look for a list with `completesCards` to find "done"). `update_card_status` has no single equivalent: choose `move_card` (change the list) or `complete_card` depending on intent. `delete_project` should map to archive, not delete.

The MCP tools that **write to production** should be tested against a staging copy first.

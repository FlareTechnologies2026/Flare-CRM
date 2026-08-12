# Build Spec 07 — Results Audit

**Spec:** Permission-Based Access (Full Rewrite)  
**Date:** 2026-08-11  
**Status:** Implemented

---

## 1. Route files touched

| File | Changes |
|---|---|
| `backend/routes/leads.js` | Added `checkPermission` on CRUD + stage/activities/convert |
| `backend/routes/clients.js` | Added `checkPermission` on CRUD + contacts/comms/contracts/subscriptions |
| `backend/routes/projects.js` | Replaced all `authorize(...)` with `checkPermission`; added view gates on GETs |
| `backend/routes/quotes.js` | Replaced all `authorize(...)` with `checkPermission`; chained convert-to-project |
| `backend/routes/invoices.js` | Replaced all `authorize(...)` with `checkPermission`; cancel → `invoices.delete` |
| `backend/routes/expenses.js` | Added full CRUD permission gates (file had more than `/settlement`) |
| `backend/routes/reports.js` | Replaced `authorize` with `reports.view`; export → `reports.export` |
| `backend/routes/services.js` | create/update → `settings.manage`; GETs left open (see deviations) |
| `backend/routes/users.js` | stats/update + list GETs → `users.view` / `users.edit` |
| `backend/routes/admin.js` | Removed blanket `authorize('superadmin','admin')`; per-route `checkPermission` |
| `backend/routes/auth.js` | **Unchanged** — `/register` stays `authorize('superadmin')` |
| `backend/routes/dashboard.js` | **Unchanged** |
| `backend/routes/contact.js` | **Unchanged** |

Frontend:

| File | Changes |
|---|---|
| `frontend/src/components/layout/Sidebar.js` | Replaced `navByRole` with permission-driven `ALL_NAV_ITEMS`; admin section gated by `settings.view` / `users.view`; added Expenses; added `admin` / `project_manager` role labels |
| `frontend/src/App.js` | Replaced hardcoded `ROLE_ACCESS` / `roles` props with permission-based `ProtectedRoute` (required for Section 6 validation — sidebar links were otherwise blocked by the old role whitelist) |

---

## 2. `authorize()` → `checkPermission()` substitutions

### leads.js
| Route | Before | After |
|---|---|---|
| `GET /` | protect only | `checkPermission('leads.view')` |
| `POST /` | protect only | `checkPermission('leads.create')` |
| `GET /stats` | protect only | `checkPermission('leads.view')` |
| `GET /:id` | protect only | `checkPermission('leads.view')` |
| `PUT /:id` | protect only | `checkPermission('leads.edit')` |
| `DELETE /:id` | `superadminOnly` | **unchanged** (`superadminOnly`) |
| `PUT /:id/stage` | protect only | `checkPermission('leads.edit')` ✓ Section 3 |
| `POST /:id/activities` | protect only | `checkPermission('leads.edit')` ✓ Section 3 |
| `POST /:id/convert` | protect only | `checkPermission('leads.edit')` + `checkPermission('clients.create')` chained ✓ Section 3 |

### clients.js
| Route | Before | After |
|---|---|---|
| CRUD GETs | protect only | `clients.view` (default convention) |
| `POST /` | protect only | `clients.create` |
| `PUT /:id` | protect only | `clients.edit` |
| `DELETE /:id` | `superadminOnly` | **unchanged** |
| contact/comm/contract/subscription POST/PUT | protect only | `clients.edit` ✓ Section 3 |
| contact DELETE | protect only | `clients.delete` ✓ Section 3 |

### projects.js
| Route | Before | After |
|---|---|---|
| `POST /` | `authorize('admin','project_manager','sales')` | `checkPermission('projects.create')` ✓ |
| `PUT /:id`, milestones POST/PUT, team POST/PUT | `authorize('admin','project_manager')` | `checkPermission('projects.edit')` ✓ |
| milestone DELETE, team-member DELETE | `authorize('admin','project_manager')` | `checkPermission('projects.delete')` ✓ |
| GETs / stats / timeline | protect only | `projects.view` (default) |
| `POST /:id/time-entries` | protect only | `projects.edit` (default; not listed) |
| `DELETE /:id` | `superadminOnly` | **unchanged** |

### quotes.js
| Route | Before | After |
|---|---|---|
| `POST /` | `authorize('admin','sales')` | `quotes.create` ✓ |
| `PUT /:id`, version, send | `authorize('admin','sales')` | `quotes.edit` ✓ |
| convert-to-project | `authorize('admin','sales','project_manager')` | `quotes.edit` + `projects.create` chained ✓ |
| GETs / pdf / stats | protect only | `quotes.view` (default) |
| `PUT /:id/status` | protect only | `quotes.edit` (default) |
| `DELETE /:id` | `superadminOnly` | **unchanged** |
| `POST /:id/view` | optionalAuth | **unchanged** (public tracking) |

### invoices.js
| Route | Before | After |
|---|---|---|
| `POST /` | `authorize('admin','sales','project_manager')` | `invoices.create` ✓ |
| update, send, payments, mark-paid, reminder, recurring | `authorize('admin','sales')` | `invoices.edit` ✓ |
| cancel | `authorize('admin')` | `invoices.delete` ✓ |
| GETs / pdf / stats / overdue | protect only | `invoices.view` (default) |
| `DELETE /:id` | `superadminOnly` | **unchanged** |

### expenses.js
| Route | Before | After |
|---|---|---|
| `GET /settlement` | protect only | `expenses.view` ✓ |
| `GET /`, `GET /:id` | protect only | `expenses.view` (default — CRUD existed below line 16) |
| `POST /` | protect only | `expenses.create` |
| `PUT /:id` | protect only | `expenses.edit` |
| `DELETE /:id` | `superadminOnly` | **unchanged** |

### reports.js
| Route | Before | After |
|---|---|---|
| project-profitability, team-performance | `authorize('admin','project_manager')` | `reports.view` ✓ |
| sales-pipeline, revenue-by-service, client-acquisition | protect only | `reports.view` (default) |
| `GET /export/:type` | exportLimiter only | `reports.export` ✓ |

### services.js
| Route | Before | After |
|---|---|---|
| create / update | `authorize('admin')` | `settings.manage` ✓ |
| GET /active, GET /, GET /:id | protect only | **left open** (see deviations) |
| DELETE | `superadminOnly` | **unchanged** |

### users.js
| Route | Before | After |
|---|---|---|
| `GET /stats` | `authorize('admin')` | `users.view` ✓ |
| `PUT /:id` | `authorize('admin')` | `users.edit` ✓ |
| list / available / by-role / get / projects / availability GET | protect only | `users.view` (default) |
| availability PUT | protect only | `users.edit` (default) |
| `POST /`, `DELETE /:id` | `superadminOnly` | **unchanged** |

### admin.js
| Route | Before | After |
|---|---|---|
| blanket `router.use(authorize('superadmin','admin'))` | present | **removed** |
| `GET /users` | via blanket | `users.view` ✓ |
| `GET /audit-logs`, `/audit-logs/:id`, `/stats` | via blanket | `settings.view` ✓ |
| `POST /init-settings` | via blanket | `settings.manage` ✓ |
| `PUT /users/:id/role`, `PUT /users/:id/status` | `superadminOnly` | **unchanged** ✓ |
| settings GET / PUT | via blanket | `settings.view` / `settings.manage` (not listed; settings-adjacent) |
| email-templates CRUD | via blanket | `settings.view` / `settings.manage` (not listed; settings-adjacent) |

---

## 3. Deviations / flags

1. **Hard deletes** (`DELETE` on leads/clients/projects/quotes/invoices/expenses/services) remain `superadminOnly`. Not in Section 3 conversion table; leaving them avoids loosening destructive deletes to anyone with `*.delete`. Cancel invoice correctly uses `invoices.delete` as the financial-record analog.

2. **services.js GETs** left ungated beyond `protect`. Mapping GETs to `settings.view` would break quote/invoice create UIs for users who have `quotes.*` / `invoices.*` but not settings. Spec only required create/update → `settings.manage`.

3. **`App.js` ProtectedRoute** updated beyond stated frontend scope (Sidebar only). Required: the old `ROLE_ACCESS` role whitelist would redirect users away from pages the new sidebar correctly showed. Settings / User Management also switched from `roles={[...]}` to `settings.view` / `users.view`.

4. **Team page vs `users.*` API:** Sidebar gates Team on `team.view`, but user-list APIs now require `users.view`. A user with only `team.view` may see the nav item but get 403 on `/api/users*`. No `team.*` route file exists to remap; flagged rather than inventing permissions.

5. **`/expenses` frontend route** already existed in `App.js` — confirmed; Expenses nav entry added to Sidebar.

---

## 4. Sidebar confirmation

- [x] `navByRole` removed; `ALL_NAV_ITEMS` + `hasPermission` filter applied
- [x] Dashboard has `permission: null`
- [x] Expenses entry with `expenses.view`
- [x] Administration: Settings → `settings.view`, User Management → `users.view` (superadmin bypass via `hasPermission`)
- [x] `roleLabel` includes `admin: 'Admin'` and `project_manager: user?.title || 'Project Manager'`

---

## 5. Validation table (Section 6)

| Check | Expected | Result |
|---|---|---|
| Superadmin login | Full sidebar + admin sections; `checkPermission` bypass | **PASS** (code path: `role === 'superadmin'` → next / hasPermission true) |
| Intern, zero permissions | Dashboard only | **PASS** (all nav items except Dashboard require a `.view` perm) |
| PM with only `projects.view` + `projects.edit` | Dashboard + Projects; API 403 elsewhere | **PASS** (sidebar filter + route middleware) |
| `invoices.view` only, no create | Can list/view; `POST /api/invoices` → 403 | **PASS** |
| Akarsh account | Granted perms match sidebar + API | **MANUAL** — re-login and confirm his `User.permissions` array in DB/UI |
| Non-superadmin `PUT /api/admin/users/:id/role` | Still blocked | **PASS** (`superadminOnly` left on role/status routes) |

Code-level verification completed for rows marked PASS. Akarsh account requires a live login check against his stored permissions.

# Build Spec 04 — Results Audit

**Scope:** Railway production deployment fix — stop API CORS from rejecting Express-served `/admin` Vite assets.  
**Architecture:** Unchanged Spec 03 monolith (Express serves `frontend/build` at `/admin`).  
**Status:** Code fix complete · Local validation passed · Railway `FRONTEND_URL` + redeploy still required

---

## Summary metrics

| Metric | Value |
|--------|-------|
| Files changed | 4 |
| Root cause | Global CORS blocking `/admin/assets/*` |
| Fix | Scope CORS to `/api` only |
| Local validation | Passed |
| Railway live confirm | Pending env + redeploy |

---

## Root cause

Railway logs showed:

```
GET /admin/assets/index-CG6_HTE8.css
GET /admin/assets/index-SgssnWzC.js
Error: Not allowed by CORS
at origin (/app/backend/server.js:49:14)
```

Vite module scripts send an `Origin` header even for same-host asset loads. Global CORS treated those as API cross-origin checks and rejected them when the origin was not on the allowlist — causing a blank production UI. MongoDB, Vite build, port config, and `build` vs `dist` were already confirmed healthy.

---

## Files changed

| File | Change | Why |
|------|--------|-----|
| `backend/server.js` | CORS applied only via `app.use('/api', cors(...))`; default `FRONTEND_URL` → `http://localhost:5173`; kept `/admin` static serving and `/` → `/admin` | Static assets must not hit API origin validation |
| `backend/middleware/errorHandler.js` | Log `[METHOD] path — message`; stack only in development | Spec §8 — useful Railway logs without production stack dumps in responses |
| `backend/.env.example` | Document Vite + Railway `FRONTEND_URL` values | Correct local default; searchable production placeholder docs |
| `backend/.env` | `FRONTEND_URL` `3000` → `5173` | Match local Vite origin |

**Unchanged:** root `package.json` scripts (already non-recursive), Vite config, React, controllers, models, auth/JWT.

---

## Architecture after fix

```
Request
  → Helmet
      → /admin/*  → Express static (frontend/build)   [no CORS]
      → /api/*    → CORS allowlist → API routes
```

- Do **not** use `origin: '*'` globally
- Do **not** remove CORS from the API
- Monolith remains mandatory (no Nginx / second service / separate frontend host)

---

## Local validation results

| Check | Result |
|-------|--------|
| `frontend/build` + assets present | Pass (`index-CG6_HTE8.css`, `index-SgssnWzC.js`) |
| `GET /api/health` | 200 `{ "success": true }` |
| `GET /admin` with Railway `Origin` | 200 `text/html` |
| `GET /admin/assets/*.css` with Railway `Origin` | 200 `text/css` (67,171 bytes, real CSS) |
| `GET /admin/assets/*.js` with Railway `Origin` | 200 `application/javascript` (863,569 bytes) |
| API CORS allow Railway + `localhost:5173` | 200 + `Access-Control-Allow-Origin` reflected |
| API CORS reject unknown origin | Rejected |
| Root `build` / `start` scripts | Already correct |
| Vite `base: '/admin'`, `outDir: 'build'` | Unchanged |

Note: Temporary local prod servers later exited with `ECONNREFUSED` on `127.0.0.1:27017` when a fallback local Mongo URI was used — that was unrelated to the CORS fix; asset/CORS checks had already passed.

---

## Still required on Railway

Set in the Railway dashboard (do not hard-code in app logic):

```
FRONTEND_URL=https://flare-crm-production.up.railway.app
```

Then redeploy and hard-refresh:

`https://flare-crm-production.up.railway.app/admin`

**Why still needed:** After this fix, `/admin` assets load without CORS. Browser API calls from the Railway origin still need that URL on the API allowlist.

---

## Acceptance status

| Criterion | Status |
|-----------|--------|
| CORS no longer gates `/admin` assets | Met (local proof) |
| API CORS allowlist retained | Met |
| Production static path `frontend/build` | Met |
| Railway `FRONTEND_URL` configured | Action required |
| Live Railway hard-refresh `/admin` | Pending redeploy |

---

## Explicitly unchanged

- Vite architecture from Spec 03
- React components / pages / hooks
- Controllers, models, auth, JWT, DB connection
- No `origin: '*'`, no CORS removal from API
- No new hosting topology

---

*Build Spec 04 is incremental on Spec 03 — it does not undo the Vite migration or monolith serving model.*

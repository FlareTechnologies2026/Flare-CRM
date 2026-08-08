# Build Spec 01 — Change Audit

**Scope:** Rebrand 6senai → Flare Technologies + fix backend default port to match frontend proxy (5002).  
**Type of changes:** Text/config edits only — no logic, schema, routes, or component structure changes.  
**Status:** Spec complete · 13 files touched · 0 remaining `6senai` hits

---

## Summary metrics

| Metric | Value |
|--------|-------|
| Files changed | 13 |
| Approx. string replacements | ~35 |
| New default PORT | 5002 |
| Remaining `6senai` hits | 0 |
| Logic / schema changes | 0 |

---

## File inventory

| File | Area | Kind | # edits |
|------|------|------|--------:|
| `backend/server.js` | Backend | Config + branding | 2 |
| `backend/package.json` | Backend | Package metadata | 2 |
| `backend/.env.example` | Backend | Config defaults | 4 |
| `backend/seeds/index.js` | Backend | Seed data + branding | 6 |
| `backend/controllers/adminController.js` | Backend | Branding | 1 |
| `backend/utils/emailService.js` | Backend | Email copy | 4 |
| `backend/utils/pdfGenerator.js` | Backend | PDF branding | 2 |
| `backend/routes/contact.js` | Backend | Contact copy | 3 |
| `frontend/package.json` | Frontend | Package metadata | 1 |
| `frontend/public/index.html` | Frontend | Document meta | 2 |
| `frontend/src/pages/Login.js` | Frontend | UI copy | 2 |
| `frontend/src/pages/Expenses.js` | Frontend | UI copy | 1 |
| `frontend/.env.production` | Frontend | Production config | 1 |

---

## Change detail by file

### 1. `backend/server.js`
- Health message: `'6senai CRM API is running'` → `'Flare Technologies CRM API is running'`
- Default PORT: `5000` → `5002` (matches frontend proxy)

### 2. `backend/package.json`
- `name`: `6senai-crm-backend` → `flare-crm-backend`
- `description`: rebranded to Flare Technologies CRM

### 3. `backend/.env.example`
- `PORT=5000` → `PORT=5002`
- `MONGODB_URI` cleared of `6senai-crm` (now a secrets placeholder string)
- `FROM_EMAIL`: `noreply@6senai.com` → `noreply@flaretechnologies.com`
- `FROM_NAME`: `6senai CRM` → `Flare Technologies CRM`

### 4. `backend/seeds/index.js`
- Default Mongo URI → `mongodb://localhost:27017/flare-crm`
- 6 seeded user emails `@6senai.com` → `@flaretechnologies.com`
- `company_name` setting → `Flare Technologies`
- Welcome template subject/body rebranded (IT services → growth needs)
- Quote template subject rebranded
- Console credential logs updated to `@flaretechnologies.com`

### 5. `backend/controllers/adminController.js`
- Default `company_name` setting → `Flare Technologies`

### 6. `backend/utils/emailService.js`
- Quote email subject → from Flare Technologies
- Invoice email subject → from Flare Technologies
- HTML template header + footer copyright rebranded

### 7. `backend/utils/pdfGenerator.js`
- Quote PDF header text → Flare Technologies
- Invoice PDF header text → Flare Technologies

### 8. `backend/routes/contact.js`
- `sourceDetails` → `Contact form (flaretechnologies.com)`
- Email header label → Flare Technologies Website
- Fallback contact email → `info@flaretechnologies.com`

### 9. `frontend/package.json`
- `name`: `6senai-crm-frontend` → `flare-crm-frontend`

### 10. `frontend/public/index.html`
- Meta description → Flare Technologies CRM
- Document title → Flare Technologies CRM

### 11. `frontend/src/pages/Login.js`
- Logo alt → Flare Technologies
- Footer `© 2024 6senai` → `© 2026 Flare Technologies`

### 12. `frontend/src/pages/Expenses.js`
- Header → Flare Technologies Expense Tracker

### 13. `frontend/.env.production`
- `REACT_APP_API_URL` → `https://crm.flaretechnologies.com/api` (**placeholder**)

---

## Behavioral impact

### Runnable fix
Backend default port is now **5002**, matching `frontend/package.json` proxy. Local API calls no longer need a `.env` PORT override to avoid `ECONNREFUSED`.

> If an existing `backend/.env` still has `PORT=5000`, that override still wins — update or remove it.

### Branding surface
User-facing copy updated in health check, login, expenses, HTML title/meta, emails, PDFs, contact form, seeds, and package names.

> `logo.avif` was intentionally not replaced (no Flare asset yet).

---

## Credentials after seed

| Role | Email | Password |
|------|-------|----------|
| Admin | `admin@flaretechnologies.com` | `admin123` |
| Sales | `sarah.johnson@flaretechnologies.com` | `password123` |
| PM | `michael.chen@flaretechnologies.com` | `password123` |
| Dev | `emily.rodriguez@flaretechnologies.com` | `password123` |

---

## Explicitly unchanged

- Sample client/company names (TechCorp, Healthcare.io, etc.)
- `frontend/public/logo.avif` asset
- Routes, models, component structure, business logic
- Known separate issues (Expenses outside Layout, quote/invoice race, unused `apiLimiter`, production static paths)
- Hand-edits to `package-lock.json` (names may regenerate on `npm install`)

---

## Placeholder to revisit

`frontend/.env.production` points at `https://crm.flaretechnologies.com/api` — a placeholder until Flare’s real production API domain is decided. Local `npm start` is unaffected.

---

## Validation status

| Check | Result |
|-------|--------|
| `grep 6senai` in js/json/html/example | 0 matches |
| Backend JS syntax (`node --check`) | Pass |
| `package.json` names | `flare-crm-backend` / `flare-crm-frontend` |
| Default PORT | 5002 |

---

*Generated from Build Spec 01 implementation audit.*

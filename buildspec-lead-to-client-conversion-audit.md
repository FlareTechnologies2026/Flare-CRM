# Build Spec — Automatic Lead-to-Client Conversion — Results Audit

**Date:** 2026-08-12  
**Status:** Implemented

---

## Files touched

| File | Change |
|---|---|
| `backend/controllers/leadController.js` | `updateLeadStage` auto-converts on `won`; shared `convertLeadToClientRecord` helper; `convertToClient` uses same helper + deletes lead |
| `backend/models/Client.js` | Unique sparse index on `convertedFromLead` |
| `frontend/src/pages/LeadDetails.js` | Removed Convert button; Won stage shows success toast with View Client; navigates to `/leads` after conversion |
| `backend/controllers/quoteController.js` | Quote→project no longer leaves a lingering `won` lead when `quote.client` exists |

**Unchanged (by design):** Leads list UI, non-`won` stage flow, Client CRUD UI, reporting queries, permission enum.

---

## Behaviour confirmation

| Requirement | Result |
|---|---|
| Stage → Won triggers conversion in backend | **PASS** |
| Client created before lead deleted | **PASS** |
| Failed create keeps lead (prior stage unchanged) | **PASS** |
| `allocatedBudget` mapped from `estimatedBudget.max` | **PASS** |
| Duplicate protection via `convertedFromLead` | **PASS** |
| No confirmation modal / no Convert button | **PASS** |
| Success toast + View Client navigation | **PASS** |
| Manual `/convert` endpoint still works (same helper) | **PASS** |

---

## Flags

1. **Reporting:** Live Lead aggregates for `stage === 'won'` will decline as converted leads are deleted. Clients with `source: 'lead_conversion'` / `convertedFromLead` hold the history. Reporting logic was not rewritten.
2. **Stuck pre-existing won leads:** Re-select **Won** in Update Stage to convert (Convert button removed).
3. **Permissions:** Won conversion also requires `clients.create` (or superadmin).

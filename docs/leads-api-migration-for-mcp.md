# Leads API: what the MCP servers need to change

The `flare-crm` and `flare-crm-prod` MCP servers call the leads API (create, update, update stage, add activity, list, get, stats). **Their source is not in this repository**, so nothing here has been changed for them. This is the list of breaking changes and the new request and response shapes. Please share the MCP repository (or its tool definitions) so it can be updated in step with the release.

**Service accounts follow the same owner rules as everyone else.** Only a `superadmin` overrides them. A service account that is not the owner of a lead gets **403** on every write to it, and cannot be chosen as an owner (an owner must be an active, non-service-account user). If the integration needs to edit leads it did not create, assign them to its own account first (only possible while a lead is unowned) or run it as a superadmin.

All endpoints return `{ success, data }`. Errors return `{ success: false, message }` (validation errors add `errors: [{ field, message }]`).

## Breaking changes

1. **Stages were renamed.** Accepted values: `new`, `contacted`, `discovery_call`, `proposal_sent`, `negotiation`, `won`, `lost`. `qualified` and `proposal` are rejected with 400 on writes (reads may still return them until the database migration has run; map `qualified` to `contacted` and `proposal` to `proposal_sent`).
2. **Creating a lead needs more.** `POST /api/leads` now requires `assignedTo` (an active user id), `source`, `servicesInterested` (at least one service id), `expectedCloseDate` and `nextFollowUpDate` (both `YYYY-MM-DD`, not in the past, IST), and at least one of `phone` / `linkedinUrl`, besides the existing `category`, name (or company for a company lead), `email` and `company`. A non-admin is no longer forced to own the lead they create.
3. **New enums.** `source`: `website, referral, linkedin, cold_call, cold_email, whatsapp, conference, advertisement, partner, other`. `category`: `custom_development, general_marketing, cosmo`.
4. **`estimatedBudget` and `expectedTimeline` are no longer accepted** on create or update (they are dropped silently; stored values are kept). Use `proposal` and `expectedCloseDate`.
5. **Owner-only writes.** `PUT /api/leads/:id`, `PUT /:id/stage`, `POST /:id/activities`, documentation routes, `POST /:id/convert`, bulk category, follow-up and duplicate routes: 403 unless the caller owns the lead or is a superadmin. An unowned lead accepts only `{ assignedTo }` from non-superadmins. `DELETE /:id` needs the owner with `leads.delete` or a superadmin.
6. **Activity types are restricted.** `POST /api/leads/:id/activities` accepts only `note`, `call`, `email`, `whatsapp`, `meeting`. `status_change` and `assignment` (and the other system types) now return 400; the server writes those itself.
7. **Logging a call, email, whatsapp or meeting on an open lead requires `nextFollowUpDate`** in the same request. `note` does not.
8. **Won keeps the lead.** `PUT /:id/stage { stage: "won" }` creates the client and returns `{ converted: true, data: { client, leadDeleted: false } }`; the lead is no longer deleted (it stays, stage `won`, `convertedToClient` set). A repeat returns the same client. A Won lead cannot be moved to any stage (400). It needs `clients.create` in addition to ownership.
9. **`GET /api/leads` returns open leads only by default.** Pass `view=won|lost|all` (or an explicit `stage`) for the rest.
10. **Stage update bodies changed** (below). `lostReason` is replaced by `lostReasonCode`.
11. **Bulk category** (`PATCH /api/leads/bulk-category`) now returns `{ matched, modified, skipped }` and skips leads the caller may not edit instead of changing them.

## New and changed request shapes

`PUT /api/leads/:id/stage`
```json
{ "stage": "proposal_sent", "proposal": { "amount": 250000, "currency": "INR", "date": "2026-10-22" } }
{ "stage": "lost", "lostReasonCode": "price_too_high", "lostNote": "optional, 100 chars max (required for other)" }
{ "stage": "contacted", "nextFollowUpDate": "2026-10-30" }
```
`proposal_sent` needs an amount and a date (sent now or already saved); `lostReasonCode` is one of `price_too_high, chose_competitor, no_response, not_a_fit, budget_or_timing, in_house, other`; reopening a Lost lead needs `nextFollowUpDate`. Moving to the stage the lead is already in is a 400.

`POST /api/leads/:id/activities`
```json
{ "type": "call", "description": "Called, asked for revised scope", "occurredAt": "2026-10-21T10:30:00Z", "subject": "emails only", "link": "https://...", "nextFollowUpDate": "2026-10-28" }
```
`occurredAt` may be in the past, never the future. The acting user is always the authenticated user.

New routes: `PUT /api/leads/:id/follow-up { nextFollowUpDate }`, `PUT|DELETE /api/leads/:id/activities/:activityId` (manual entries only), `POST /api/leads/:id/proposal/file` (multipart `file`, PDF up to 1 MB), `POST /api/leads/:id/duplicates/dismiss { otherLeadId }`, `GET /api/leads/flag-counts?view=open|won|lost|all`, `POST /api/leads/import { defaults, rows }` (up to 200 rows), `GET /api/reports/lead-metrics?from&to&owner&category`.

`PUT /api/leads/:id` also accepts `proposal: { amount?, currency?, date? }` (merged with the saved proposal), `linkedinUrl`, `expectedCloseDate` and `nextFollowUpDate`. It cannot clear the owner, the services, both contact routes, or the dates.

## Response changes

- A lead now carries `linkedinUrl`, `expectedCloseDate`, `nextFollowUpDate`, `proposal { amount, currency, date }`, `lostReasonCode`, `lostNote`, `lostAt`, `phoneKey`, `linkedinKey`. `stage` is one of the new names. `activities[]` entries have `occurredAt`, `subject`, `link`, and new system types `lead_created`, `proposal`, `follow_up`, `duplicate_dismissed`.
- `POST /api/leads` and `GET /api/leads/:id` add `possibleDuplicates: [{ id, name, matching: "email"|"phone"|"linkedin" }]`.
- `GET /api/leads` accepts `view`, `flag`, `followUp=overdue|due_today|this_week|upcoming|missing`, `assignedTo=unassigned` and `sort=followUp`.
- `GET /api/dashboard` `leads.pipelineValue` is now the proposal value in rupees (not the old budget in dollars); `leads.proposalsPending` and `leads.overdueFollowUps` are new; `leads.qualified` now counts the Contacted stage. `GET /api/dashboard/pipeline` returns the seven stages and Won / (Won + Lost) as the conversion rate.

## Suggested tool changes

| Tool | Change |
|---|---|
| `create_lead` | add required `assignedTo`, `source`, `servicesInterested`, `expectedCloseDate`, `nextFollowUpDate`, phone or LinkedIn; new enums |
| `update_lead` | add `proposal`, `linkedinUrl`, dates; drop budget and timeline; expect 403 for non-owners |
| `update_lead_stage` | new stage names and the conditional fields above |
| `add_lead_activity` | only the five manual types; add `occurredAt`, `subject`, `link`, `nextFollowUpDate` |
| `list_leads` | add `view`, `flag`, `followUp`; note the open-only default |
| `get_lead_stats` | read the new dashboard keys, or use `GET /api/reports/lead-metrics` |
| `convert_lead_to_client` | the lead is kept, not deleted |
| `delete_lead` | owner (with `leads.delete`) or superadmin only |

The MCP tools that **write to production** should be tested against a staging copy first.

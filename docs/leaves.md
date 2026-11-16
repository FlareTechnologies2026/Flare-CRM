# Leaves: how it works

## Two workflows
- **Regular leave** (stored `leaveType: monthly_paid`): paid leave under the company's "twice a month" arrangement. Read as **2 paid days per IST calendar month** (the rule the code always had); the allowance is a setting. **Pending and Approved days both count**, so nobody can queue more than the allowance. Rejected, Cancelled, Expired and deleted requests release their days. A range that crosses a month is split by working day (stored in `monthDays`); older records without `monthDays` count wholly in their start month, exactly as before.
- **Longer leave** (stored `longer`): a formal application with a reason of at least 30 characters, no allowance. Submitting it always emails the CEO (default `ceo@flaretechnologies.in`, changeable by the superadmin in the leave policy). That email is a notification only: the request stays Pending until an authorised administrator decides it in the CRM.

A **working day** is Monday to Saturday that is not a paid company holiday (one function: `isWorkingDay` in `utils/leaveDays.js`, which every day count and the month-end window use). See "Company holidays" below. Every date is an IST calendar date; stored dates are that day at 00:00:00Z (the same instants the module has always stored, so `services/analytics/work.js` is unaffected). The apply form gets its day count, allowance impact and overlap warnings from `POST /api/leaves/preview`; the client has no copy of the algorithm.

## The leave bank (cumulative balance)
Switched on by the superadmin setting **Leave balance starts in** (`bankStartMonth`, `YYYY-MM`) in the leave policy. **While it is unset everything above and below describes the old per-month cap and nothing else changes.** Once set, the bank governs:
- **One shared balance per person.** Each IST month adds `regularAllowanceDays` (now the *monthly credit*, default 2). Unused days carry forward for ever: no cap, no expiry. Sick / Paid is a label (`category`) chosen on each application; it never changes the balance or approval.
- **Credits** are rows in `LeaveLedger` (append-only: `accrual`, `opening`, `adjustment`), created lazily and exactly once by `ensureAccruals` in `services/leaveBank.js` the first time a balance is needed. There is **no cron**: the unique key `accrual:<userId>:<YYYY-MM>` makes the upsert idempotent under repeated and parallel reads, and a first visit after months away credits every missing month at once. The month's rate is frozen in the row; a later rate change affects only months not yet credited. If the write fails the balance is still computed in memory.
- **Debits are never stored.** They are derived from Leave rows (`isActive`, Pending or Approved), split by month. Reject, cancel, expiry, admin-cancel and soft delete therefore give the days back exactly once. Regular leave always counts; a longer leave counts only if `chargedToBank` (set on longer leave created while the bank is on), so longer leave from before go-live stays free.
- **The invariant** (`getBankTimeline` / `checkBankRequest`): `running[m] = running[m-1] + credit[m] - debit[m]` must be >= 0 for every month from the first month a request touches onward. Leave cannot spend credit from months that have not started, and a new booking cannot push a later booked month negative. Future months count at the current rate (a virtual credit) so next month's leave can be booked early. `available` = the lowest running balance from this month on.
- **Start and eligibility.** Per person: `max(bankStartMonth, month of User.createdAt)`; active, non-service accounts only; the whole month's credit is given for the first month. The start month cannot be in the future and cannot change once any credit exists (409). Nobody is given credit for months before it; a reactivated person is credited for the gap, and the remedy is a negative adjustment.
- **Routing.** More than 2 chargeable days (Sundays excluded, Saturdays count) must be a longer leave (`USE_LONGER_LEAVE`, 400). A longer leave of 1-2 days is still accepted. Longer leave has no separate allowance; it draws from the same bank. `category` is required on every new application and `reasonCategory` (`serious_health`, `emergency`, `personal_planned`, `other`) on longer leave, but only once the bank is on.
- **Concurrency.** Submit, approve and adjustments run inside the per-person lock; approve re-checks the whole bank (and required documents) under it.
- **Statement and adjustments.** `GET /api/leaves/bank/statement` (own, or anyone's with `leaves.manage`). Superadmin: `POST /api/leaves/bank/adjustments` (`days` +/-, reason, client `requestId` so a retry is a no-op; a negative one that would take a balance below zero is refused).

### Month-end documents
A **longer** leave needs a supporting document when any chargeable day of it falls on day >= 25 or <= 5 of its month (25th through the 5th of the next month, IST, any year or leap year) **and** its reason type is `serious_health` (medical proof) or `emergency`. The leave dates decide it, never the submit date. Otherwise files are optional. The server decides and enforces this at submit (`DOCUMENT_REQUIRED`, 400) and again at approval; the result is stored on the leave (`monthEndWindow`, `documentationRequired`) and not recomputed. Up to 3 PDF/JPG/PNG files, content-checked, sent as `multipart/form-data` (field `documents`), same size limit and storage quota as lead/client documents. Download: `GET /api/leaves/:id/documents/:docId` for the owner, `leaves.manage` holders and superadmin (anyone else gets 404), as an attachment with safe headers, audited. Storage keys never appear in any JSON, log or email, and documents are never emailed. Files are not purged when a leave is rejected, cancelled or deleted (no retention rule has been decided).

### Rolling out
1. Deploy with `bankStartMonth` unset (old behaviour). 2. As superadmin, open `GET /api/leaves/bank/reconciliation?startMonth=YYYY-MM`: a read-only dry run per person (months credited, credits, regular days that would be debited from existing rows, resulting balance, and flags: `CREATED_AFTER_START`, `NEGATIVE_BALANCE`, `LEGACY_ROWS_WITHOUT_MONTH_SPLIT`, `LONGER_LEAVE_NOT_CHARGED`). It writes nothing. 3. Set **Leave balance starts in** in the Policy tab (default: the current month, so nobody is credited for history that cannot be proven). Rollback is reverting the code: ledger rows are additive and inert.

## Paid sick leave and unpaid leave (category rules)
Source: the Policy Handbook (FT-HR-04, section 4.1 and 4.5). **The only paid leave is paid sick leave: 2 days per calendar month; unused days lapse at the end of the month; no carry-over, no encashment; it applies from the joining date. Every other absence is unpaid (loss of pay), and so are sick days beyond the 2.** There is no cumulative paid bucket.

Switched on by the superadmin setting **Paid sick and unpaid leave rules start in** (`categoryRulesStartMonth`, `YYYY-MM`) and **Paid sick leave per month** (`sickMonthlyDays`, default 2). **While `categoryRulesStartMonth` is unset nothing in this section applies and the bank behaves exactly as above.** It needs `bankStartMonth`, cannot be in the future or before it, and cannot change once any paid sick credit exists (409).
- **From that month on** `category` is real: `sick` is charged to that month's paid sick balance, `unpaid` is charged to nothing and has no cap. New applications accept `sick` or `unpaid` only (`paid` is refused, 400); a category is required. Regular leave is still 1 or 2 working days, otherwise longer leave. The 25th-to-5th document rule is unchanged. Floating holidays, the 2-working-day notice for unpaid leave and the medical certificate for sick leave over 2 consecutive days are not enforced in software.
- **Sick timeline** (`getSickTimeline` in `services/leaveBank.js`): each month stands alone, `closing = credit - approved - reserved`, which must stay >= 0 for every month a request touches. Nothing carries forward, so the reset needs no write. Credits are lazy idempotent `LeaveLedger` rows (`category: 'sick'`, key `accrual:<userId>:sick:<YYYY-MM>`), created with the same upsert as the bank (no cron, no lock). Future months count at the current rate, so next month's sick leave can be booked early.
- **Debits** are derived from Leave rows with `category: 'sick'` (Pending reserves, Approved uses), split by `monthDays`. Reject, cancel, expiry, admin-cancel and soft delete give the day back exactly once. Older rows labelled `paid`, or with no category, are **never** charged to sick and never given a category: reconciliation flags them. Approval re-checks the sick month under the per-person lock using the leave's own category, so it cannot deduct twice.
- **A sick request over the month's remaining days is refused** (`SICK_EXCEEDED`): "You have N paid sick days left in <month>. Apply for the remaining days as unpaid leave." There is no automatic split. A longer leave across two months is checked month by month.
- **Months before the start month** stay under the legacy shared bank as read-only history: legacy credits stop at the month before the start month, and a Pending row that straddles it is checked by the legacy bank for its earlier months and by the sick rules for its later months. **Whatever is left on the legacy shared balance lapses** (the handbook has no paid carry-over); no row is written for that.
- **Adjustments** now need `category: 'sick'` and a month at or after the start month, and change that month only. Legacy adjustment rows are untouched.
- **API (additive).** Preview, balance and summary keep every existing key and add `sick` (`monthlyDays`, `used`, `reserved`, `remaining`, `resetsOn`, and a per-month `projection` on preview), `unpaid.noBalanceUsed` and `warnings`. The old `allowance` / `bank` / `usedApproved` / `remaining` fields are filled from the sick figures. Statement adds `categoryRules`.

### Cutover plan (nothing in it is run by the app or by a script)
1. Deploy with `categoryRulesStartMonth` unset.
2. As superadmin run `GET /api/leaves/bank/reconciliation?cutoverMonth=YYYY-MM` (read-only; writes nothing and never credits anyone). Per person it shows the legacy balance at the end of the month before (it lapses), their Pending and Approved leave from the cutover on split by label (`sick`, `unpaid`, `paid`, `unlabelled`), and flags `LEGACY_BALANCE_LAPSES`, `PAID_OR_UNLABELLED_ROWS_AFTER_CUTOVER` (older rows that would count as unpaid, for HR and payroll), `SPANS_CUTOVER`, plus the existing flags. HR acknowledges the lapsing balances and flagged rows.
3. Set **Paid sick and unpaid leave rules start in** in the Policy tab. Recommended: the first of next month, so no month is split between two rule sets.
4. Rollback is reverting the code: ledger rows are additive and inert.

## Company holidays
`backend/data/holidays.json` is the one dataset (Festival Holiday Calendar FT-HR-HC-01 v1.0, effective 10 Nov 2026, covering 10 Nov 2026 to 31 Dec 2027): 12 paid holidays, each `{ date, name, type, note? }`, plus `calendarVersion`, `coverage` and `source`. `services/holidays.js` is pure and validates it when loaded (valid date keys, no duplicates, every entry named and typed, dates inside the coverage), so a typo fails loudly. The per-employee floating holiday is not a company holiday and is not in the file.
- **Day counting.** Holidays are non-working like Sundays; Saturdays stay working days; a holiday on a Sunday (15 Aug 2027) is excluded once; dates before 10 Nov 2026 are not holidays. Preview, submit, approve, cross-month splitting and the month-end window all use the same predicate. **Stored `days` / `monthDays` are never recomputed**, so a later calendar change cannot alter an existing leave. Holiday exclusion applies to new requests for everyone, whether or not the category rules are on.
- **Beyond the calendar.** A range running past 31 Dec 2027 gets a warning (`BEYOND_HOLIDAY_CALENDAR`), not an error: later holidays are not known yet and count as working days.
- **API.** `GET /api/leaves/holidays?year=YYYY` (login + `leaves.view`; no admin CRUD) returns `{ calendarVersion, coverage, source, year, holidays }`. The Leave page's holiday card reads only this endpoint.
- **Adding or revising holidays** (for example a published official date, an extra declared holiday, or the 2028 calendar): edit `backend/data/holidays.json`, update `calendarVersion` (and `coverage` if it grows), and deploy. Review through git; no database change.

## Who can do what
| Permission | Allows |
| --- | --- |
| `leaves.view` | See your own leave and balance, and the policy |
| `leaves.create` | Apply, preview, cancel your own leave |
| `leaves.manage` | (unchanged) See everyone's leave; approve or reject; see undelivered emails |
| `leaves.override` | (new, in no default access level) Cancel someone else's approved leave; soft-delete a record. Always with a reason, never on your own record |
| superadmin | Everything above, plus the leave policy and manual email retry |

Access level (`role`) and job designation never decide leave actions; only these permissions (and the superadmin bypass) do. Nobody can approve, reject, admin-cancel or delete **their own** request, whatever they hold. A superadmin's own request therefore needs another approver.

## Lifecycle
`Pending` -> `Approved` / `Rejected` / `Cancelled` / `Expired`; `Approved` -> `Cancelled`. Every transition is a conditional update on the expected current status: if the record changed in the meantime the API answers 409 and nothing is repeated.
- Reject needs a reason (5+ characters). Approve takes an optional comment.
- The applicant can cancel Pending anytime and Approved leave up to the day before it starts. Approved leave that has started, or an administrator's cancellation, goes through `leaves.override` + reason. A cancelled approved record keeps its dates, reviewer and decision; the cancellation is its own history entry.
- Edits are not offered: cancel and apply again.
- Delete is a soft delete (`isActive=false`, `deletedBy/At/Reason`), audited, nobody is emailed. Never a hard delete.
- Expiry (leave tick): regular Pending leave after `regularPendingExpiryHours` (default 72, was a fixed 24); any Pending leave whose first day has passed. Longer leave never expires by time alone. Legacy `Expired` rows are unchanged.
- The history on each record (`history`) is written only by server code. Records created before this change get an equivalent timeline rebuilt when read.

## Emails
Recipients are resolved from the database when sent: the applicant; reviewers (active, non-service users with `leaves.manage`, plus active superadmins); and, for longer leave, the CEO address. De-duplicated by lowercased email; the person who acted is not emailed as a reviewer or CEO about their own action.

| Event | Applicant | Reviewers | CEO (longer only) |
| --- | --- | --- | --- |
| Submitted | confirmation | yes | yes |
| Approved / Rejected | yes (with the comment) | no | decision notice |
| Cancelled by the applicant | confirmation | yes | yes |
| Cancelled by an administrator | yes | no | yes |
| Expired | yes | no | yes |
| Deleted | no | no | no |

The status change is committed first. Each email is a `LeaveNotification` row (unique per leave, event and recipient), claimed before sending and marked sent only after the email service reports success. A failure never touches the leave; failed rows are retried by the leave tick (up to 8 attempts) and listed for `leaves.manage` holders on the Leave page. Logs carry ids and states only.

## Leave policy (superadmin)
`LeavePolicy` (one document): `regularAllowanceDays` (default 2; with the bank on it is the monthly credit), `regularPendingExpiryHours` (default 72), `ceoRecipient`, optional `bankStartMonth`. Missing or invalid values fall back to the code defaults. Changes go through `PUT /api/leaves/policy` only and are audited (entity `settings`). The CEO address is deliberately not in `Settings`, because `PUT /api/admin/settings` lets any `settings.manage` holder write any key.

## Schedule
`.github/workflows/leave-tick.yml` calls `GET /api/cron/leaves` with `Authorization: Bearer $CRON_SECRET` every 15 minutes (UTC `*/15 * * * *`; the interval means the same in IST). It expires leave per the policy, emails the applicants, then sends or retries every waiting email. Idempotent. Secrets: `APP_URL` and `CRON_SECRET` (the same ones the other schedulers use).

### Retiring the old expiry job (needs approval, not done yet)
1. Deploy the backend, run **Leave tick** once by hand (workflow_dispatch) and check it goes green.
2. Disable, then delete, `.github/workflows/cron-expire-leave-applications.yml`.
3. Delete `backend/jobs/expireLeaveApplications.js`, `backend/scripts/cron/run-expire-leave-applications.js` and the `job:expire-leave-applications` script in `backend/package.json`.
Until step 2 both run, and the old one still expires at a fixed 24 hours without emails or history.

## Not removed yet (dead code, listed for approval)
`emailTemplates.leaveApplied` in `utils/emailService.js`, `notifyLeaveApplication` in `utils/notifications.js`, and `countBusinessDays` / `attributedMonthKey` / `MONTHLY_PAID_ALLOWANCE` in `utils/leaveDays.js` are no longer used by the Leaves module.

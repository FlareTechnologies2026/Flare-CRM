# Leaves: how it works

## Two workflows
- **Regular leave** (stored `leaveType: monthly_paid`): paid leave under the company's "twice a month" arrangement. Read as **2 paid days per IST calendar month** (the rule the code always had); the allowance is a setting. **Pending and Approved days both count**, so nobody can queue more than the allowance. Rejected, Cancelled, Expired and deleted requests release their days. A range that crosses a month is split by working day (stored in `monthDays`); older records without `monthDays` count wholly in their start month, exactly as before.
- **Longer leave** (stored `longer`): a formal application with a reason of at least 30 characters, no allowance. Submitting it always emails the CEO (default `ceo@flaretechnologies.in`, changeable by the superadmin in the leave policy). That email is a notification only: the request stays Pending until an authorised administrator decides it in the CRM.

Working days exclude Sundays only (one function: `isWorkingDay` in `utils/leaveDays.js`). There is no company-holiday concept in the CRM. Every date is an IST calendar date; stored dates are that day at 00:00:00Z (the same instants the module has always stored, so `services/analytics/work.js` is unaffected). The apply form gets its day count, allowance impact and overlap warnings from `POST /api/leaves/preview`; the client has no copy of the algorithm.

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
`LeavePolicy` (one document): `regularAllowanceDays` (default 2), `regularPendingExpiryHours` (default 72), `ceoRecipient`. Missing or invalid values fall back to the code defaults. Changes go through `PUT /api/leaves/policy` only and are audited (entity `settings`). The CEO address is deliberately not in `Settings`, because `PUT /api/admin/settings` lets any `settings.manage` holder write any key.

## Schedule
`.github/workflows/leave-tick.yml` calls `GET /api/cron/leaves` with `Authorization: Bearer $CRON_SECRET` every 15 minutes (UTC `*/15 * * * *`; the interval means the same in IST). It expires leave per the policy, emails the applicants, then sends or retries every waiting email. Idempotent. Secrets: `APP_URL` and `CRON_SECRET` (the same ones the other schedulers use).

### Retiring the old expiry job (needs approval, not done yet)
1. Deploy the backend, run **Leave tick** once by hand (workflow_dispatch) and check it goes green.
2. Disable, then delete, `.github/workflows/cron-expire-leave-applications.yml`.
3. Delete `backend/jobs/expireLeaveApplications.js`, `backend/scripts/cron/run-expire-leave-applications.js` and the `job:expire-leave-applications` script in `backend/package.json`.
Until step 2 both run, and the old one still expires at a fixed 24 hours without emails or history.

## Not removed yet (dead code, listed for approval)
`emailTemplates.leaveApplied` in `utils/emailService.js`, `notifyLeaveApplication` in `utils/notifications.js`, and `countBusinessDays` / `attributedMonthKey` / `MONTHLY_PAID_ALLOWANCE` in `utils/leaveDays.js` are no longer used by the Leaves module.

# Attendance: how it works

Staff check in and out from the CRM in a browser. The server decides the time, whether the punch was at the office, and how the day is shown. **Built so far: phase A** (policy, check-in and check-out, Today card, My month), **phase B** (approved leave, Absent, the Team view) **phase C** (WFH and correction requests, WFH days, emails) **and phase D** (reports, CSV, the list of unverified punches, and the location clean-up, which is **off**).

## On and off
Attendance is **off until the superadmin saves a start date** (Settings, Attendance). While it is off there is no menu item and no page, and punches answer 403 `ATTENDANCE_OFF`. A start date in the future shows the page with "starts on", and punches still answer `ATTENDANCE_OFF` until that day. The start date needs an office location and cannot be set in the past. Clearing it switches the feature off again; recorded days are kept.

## Is the person at the office?
`evaluatePunch` in `utils/attendanceRules.js` decides this. It is a pure function.
- **Office staff.** Verified when the distance (in whole metres) is within `radiusMeters` (300) and the accuracy is within `maxAccuracyMeters` (150). Otherwise the punch is saved and flagged `OUTSIDE_GEOFENCE`, `LOW_ACCURACY` or `NO_LOCATION`. A punch is never blocked because of location.
- **The office network is not checked.** That option was removed. Older punches keep their `ipMatched` value, which is not shown.
- **Remote staff** (`User.workMode: 'remote'`, changed in User Management with `users.edit`, audited). Always verified. A location is stored if given, but no distance is worked out or stored.
- **A WFH day.** The same as remote staff, for that day only. It is a WFH day when it is a working Saturday, a WFH request was approved, or the superadmin declared it (`services/attendanceWfh.js`).

**Every Saturday is work from home** for everyone, permanently; there is no setting. A Saturday that is a company holiday stays a day off. Because nothing is stored, this also applies to Saturdays that are already past. A WFH request for a Saturday answers 409 `ALREADY_WFH`.

The mode is fixed at check-in. If WFH is allowed after someone checked in, the stored mode and check-in stay as they were, but the day is shown as WFH, is not tagged `unverified`, and the check-out is not located. Someone can explain a flagged punch once, on the same day, with `POST /note`. The result is only known after the punch, so the note comes after it.

Geolocation can be faked on some phones. A verified punch is good evidence, not proof.

## The day
One `AttendanceDay` per person per IST date (unique index). Check-in and check-out are single conditional writes, so double taps and two devices cannot record two. A check-out never crosses midnight.

**No check-in on a day off or on leave.** `POST /check-in` answers 400 `DAY_OFF` on Sundays and company holidays and 409 `ON_LEAVE` when approved leave covers today. Pending leave does not block.

**Automatic check-out at the end of the working day** (`workEnd`, 6:30 PM IST). Someone still checked in is checked out at that time.
- The leave tick (`GET /api/cron/leaves`, every 15 minutes) calls `closeOpenDays`, which stores `checkOut { at, auto: true }` and a history entry `auto_checked_out`. It is safe to repeat and catches up after a gap. A stored check-out does not move when `workEnd` is changed later.
- Until the tick has run, the day is read as if it were already closed.
- From `workEnd`, check-in and check-out answer 409 `DAY_ENDED`, and a correction cannot put a time after it.
- The day has `autoCheckOut: true` and the `auto_checked_out` tag, and is never `left_early`. A manual check-out in the last minute before `workEnd` is not `left_early` either.
- **Days from before this was released are not rewritten.** The first tick saves `autoCheckOutFrom` (that day) on the policy, and only days from then on are closed. An earlier day without a check-out still reads as 9 hours and stores nothing. Closing those old days would be a bulk update, which needs the owner's approval, a verified backup and a dry run first.
- Nothing can detect someone who leaves early without checking out: they are credited until `workEnd`. Reports count automatic check-outs per person.

**Daily limit and extra time.** A day counts at most `dailyCapMinutes` (540, set in Settings). Anything beyond it is `extraMinutes`, shown and totalled separately, not added to the hours and **never counted as overtime**. It is worked out when read.

**The status is never stored.** `getDayStatus` works it out when a day is read, and every view must use it. The first match wins:

| Status | When |
| --- | --- |
| `day_off` | Sunday or a company holiday (`isWorkingDay`). Hours are not counted |
| `on_leave` | An approved, undeleted leave covers the date. Pending leave does not count. Hours are not counted, even if leave was approved after a check-in; the punches stay on the record |
| `not_tracked` | Before the start date, or before the person's account was created |
| `present` / `wfh` | There is a check-in; `wfh` on a WFH day. Tags: `late` (after `workStart` + grace, to the second), `left_early`, `auto_checked_out`, `unverified` |
| `absent` | No check-in on a past day, or today after `workEnd`. A WFH day without a check-in is absent too |
| `not_checked_in_yet` / `upcoming` | Today before `workEnd` / a future day. `wfh_day` marks a planned WFH day |

`loadDays` in `services/attendance.js` fetches the records, the leave and the WFH days for a set of people and dates. Today, My month and the Team view all use it, and so do the reports, so they cannot disagree.

Because statuses are derived, approving or cancelling a leave later changes the day, and changing the working hours also changes how past days are shown.

## Requests
Two types, in `AttendanceRequest`: **WFH** (today or later, one working day each) and **correction** (the check-in, the check-out, or both). Both need a reason of 10 characters. One request of a type can wait per person and day.

- Corrections are for today or the last `correctionWindowDays` (7, in Settings). The window is checked when the request is sent; an approver may decide it later.
- Times are sent as `HH:MM` on the request's date, so a correction cannot reach another day. They cannot be in the future, and the result must have a check-in before its check-out.
- Anyone with `attendance.manage` decides, but never their own request. Rejecting needs a reason. Two decisions at once: the second gets 409 `STATUS_CHANGED`.
- **Approving a correction** writes the times, sets `corrected`, and keeps the original punches in the day's `history` (time, result, distance and note, but no coordinates). A corrected punch counts as verified. If the day changed while the approver was deciding, nothing is written, the request goes back to waiting, and the answer is 409 `DAY_CHANGED`.
- People can cancel their own request while it is waiting. An approved WFH request cannot be withdrawn.

## WFH days
The superadmin can declare a working day, today or later, as WFH for everyone or for some people (Settings, Attendance). Saturdays already are, so declaring one answers 409 `ALREADY_DECLARED`. Removing one needs a reason and keeps the row (`isActive: false`). A day that is over cannot be removed.

## Emails
| When | Who gets it |
| --- | --- |
| A request is sent | Active people with `attendance.manage` and superadmins, except the person asking and service accounts |
| A request is approved or rejected | The person who asked, with the comment |
| A WFH day is declared or removed | The people it covers. For a day for everyone: people with `attendance.mark`, except remote staff and superadmins |

Each email is tried once, after the change is saved. A failure is logged with ids only and does not affect the change; there is no retry. `LeaveNotification` could not be shared because its rows belong to a leave.

## The Team view
For `attendance.manage`: everyone's status for one day, past or future. It lists active people who hold `attendance.mark` themselves, plus anyone with a record on that date (so people who have since left still show). Superadmins have every permission without being expected to check in, so they are listed only on days they did. Active people without `attendance.mark` are counted in `cannotCheckIn`, so a missing grant is noticed. Managers see times, results, distances and notes. They do not see coordinates, or the type or reason of a leave.

## Reports
For `attendance.manage` (`services/attendanceReports.js`). One row of totals per person for a month, or for any range `from` to `to` (both included, at most 366 days, years 20xx, not together with `month`), and with `user` that person's days too. A range answers `month: null` with `from` and `to`; a month answers all three. They are the same totals as in My month: `present` includes the WFH days, approved leave later in the month is counted, and hours are the counted hours (within the daily limit, nothing for days off or leave). Totals include `autoCheckedOut` and `extraMinutes`. A range cannot end in the future. The screen offers this week, last 7 days, last month or any two dates.

It lists the same people as the Team view. Someone who was deactivated is counted up to the last day they checked in within the period, because the CRM does not record when a person left and every later day would otherwise count as absent. Deactivated people without a check-in in the period are not listed.

The CSV also needs `reports.export`. For a month the first column is `Month` and the file is `attendance-YYYY-MM.csv`; for a range it is `Period` (`from to to`) and `attendance-<from>_<to>.csv`. It has decimal hours, is audited, and protects against names that a spreadsheet would run as formulas.

**Unverified punches** (`GET /flags`) are listed with the reason, the distance and the note, for up to 3 months at a time. Punches on WFH days are left out. The list is for reading: there is no "reviewed" mark. Coordinates are in none of these.

## API (`/api/attendance`)
| Route | Needs |
| --- | --- |
| `GET /today`, `GET /me?month=YYYY-MM` | `attendance.view`; always your own |
| `GET /team?date=YYYY-MM-DD` (today if left out) | `attendance.manage` |
| `GET /report?month=&user=` or `?from=&to=&user=` (this month if left out) | `attendance.manage` |
| `GET /report.csv?month=` or `?from=&to=` | `attendance.manage` and `reports.export`; 20 an hour |
| `GET /flags?from=&to=&page=` (the last 30 days if left out) | `attendance.manage` |
| `POST /check-in`, `POST /check-out` with `{ lat?, lng?, accuracy?, note? }` | `attendance.mark` |
| `POST /note` with `{ punch: 'checkIn' \| 'checkOut', note }` | `attendance.mark` |
| `GET /requests?mine=1&status=&page=` | `attendance.view` or `attendance.manage`. Your own; everyone's with `attendance.manage` unless `mine` |
| `POST /requests` with `{ type, date, checkInAt?, checkOutAt?, reason }` | `attendance.mark` |
| `PATCH /requests/:id/status` with `{ status, comment? }` | `attendance.manage` |
| `POST /requests/:id/cancel` | `attendance.mark`; your own, while waiting |
| `GET /wfh-days` | `attendance.view`. From today on; the superadmin sees all of them, others the ones that cover them |
| `POST /wfh-days` with `{ date, scope, users?, reason }`, `DELETE /wfh-days/:id` with `{ reason }` | superadmin |
| `GET /policy` | `attendance.view`; office coordinates go to the superadmin only |
| `PUT /policy` | superadmin |
| `POST /policy/test` | superadmin. Says what a check-in from here would say, and records nothing. It works while the feature is off, so the pinned location can be checked before going live |

The three `POST` routes for punches and notes share a limit of 10 a minute per person, and sending requests is limited to 20 an hour. Service accounts get 403 everywhere. Errors carry a `code`: `ATTENDANCE_OFF`, `ALREADY_CHECKED_IN`, `NOT_CHECKED_IN`, `ALREADY_CHECKED_OUT`, `NOTE_NOT_ALLOWED`, `OFFICE_REQUIRED`, `START_IN_PAST`, `INVALID_HOURS`, `DAY_ENDED`, `FUTURE_DATE`, `PAST_DATE`, `DAY_OFF`, `BEFORE_START`, `ON_LEAVE`, `ALREADY_WFH`, `ALREADY_REQUESTED`, `OUTSIDE_CORRECTION_WINDOW`, `CHECK_IN_REQUIRED`, `INVALID_TIMES`, `SELF_REVIEW`, `REASON_REQUIRED`, `STATUS_CHANGED`, `DAY_CHANGED`, `ALREADY_DECLARED`, `UNKNOWN_PERSON`.

## Permissions
`attendance.view`, `attendance.mark`, `attendance.manage` (the Team view and deciding requests). **Nobody gets them automatically.** The code defaults in `accessLevelDefaults.js` are copied into the `Role` collection only when a role is first created, so the Admin, Full Time and Intern roles already in a database do not change. Add the permissions to those roles in User Management, Manage roles; until then new users do not get them either. Existing people need them granted as well.

## Privacy
Location is read only when someone taps Check in or Check out. A notice is shown before the first check-in. Audit entries hold ids, dates and outcomes: no coordinates, no IP addresses and no request reasons. 

### Clearing old locations (off)
`services/attendanceRetention.js` can clear `lat`, `lng` and `accuracy` from days older than `locationRetentionDays` (90). Times, results, flags, distances and notes stay. It runs with the leave tick (`GET /api/cron/leaves`, every 15 minutes) and **does nothing unless `ATTENDANCE_LOCATION_CLEANUP=true` is set on the server**.

What it clears cannot be brought back, so switching it on needs the owner's approval and a verified backup. Settings, Attendance shows the superadmin how many days a run would clear; that count only reads. The privacy notice changes its wording by itself when the clean-up is on.

## Going live
1. Deploy with no start date.
2. In the office, on a phone: Settings, Attendance, **Use my current location**, save, then **Test from here**. It should say "At office".
3. Set remote staff to Remote in User Management, and grant the permissions.
4. Save a start date, ideally a Monday.

## Live status and calendar

The **Team status** tab shows who is available now. It is worked out when read (`services/attendancePresence.js`). The only thing stored is `presence { status, since, until?, note? }` on today's `AttendanceDay`, overwritten on each change, so there is no history of statuses and nothing in the audit log.

The first rule that applies wins: `on_leave`, `day_off`, `not_checked_in`, `checked_out` (by hand, or automatically from `workEnd`), the status the person chose (`away`, `on_call`, `in_meeting`, `do_not_disturb`), `in_meeting` from a scheduled meeting they attend or organised, then `available`. A chosen status is ignored after its `until` time. Choosing `available` at or after a meeting's start overrides it until a later meeting starts. A WFH day is shown as a badge beside the status.

The list holds active people who have `attendance.mark` (superadmins only when checked in), plus anyone else active who checked in today. Everyone with `attendance.view` sees name, job role, avatar, status, the note and the end time. `attendance.manage` also sees check-in time, `late` and `unverified`, and distance. Coordinates, leave type and reason and meeting titles are never sent. The person's own status is a dot on their avatar in the header. The page reloads every minute while visible.

| Route | Needs |
|---|---|
| `GET /api/attendance/live` | `attendance.view` |
| `PUT /api/attendance/status` with `{ status, until?, note? }`, `DELETE /api/attendance/status` | `attendance.mark`, checked in, before `workEnd` (otherwise 409 `NOT_CHECKED_IN` or `DAY_ENDED`); 10 a minute per person. Without `attendance.view` the answer holds your own status only |

**Calendar.** `GET /api/calendar/people?date=` (`calendar.view`) lists active people, each with `dayStatus` (`on_leave`, `day_off`, `wfh` or null) for the By person view. `GET /api/calendar/month` and `/day` accept `users=id,id` and then return only meetings one of them takes part in or organised; the screen keeps the choice in the address. `calendar.view` is in the code defaults for Admin, Full Time and Intern. As with the attendance permissions, roles already in a database do not change, so grant it in User Management, Manage roles.

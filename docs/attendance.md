# Attendance: how it works

Staff check in and out from the CRM in a browser. The server decides the time, whether the punch was at the office, and how the day is shown. **Built so far: phase A** (policy, check-in and check-out, Today card, My month), **phase B** (approved leave, Absent, the Team view) **phase C** (WFH and correction requests, WFH days, emails) **and phase D** (reports, CSV, the list of unverified punches, and the location clean-up, which is **off**).

## On and off
Attendance is **off until the superadmin saves a start date** (Settings, Attendance). While it is off there is no menu item and no page, and punches answer 403 `ATTENDANCE_OFF`. A start date in the future shows the page with "starts on", and punches still answer `ATTENDANCE_OFF` until that day. The start date needs an office location and cannot be set in the past. Clearing it switches the feature off again; recorded days are kept.

## Is the person at the office?
`evaluatePunch` in `utils/attendanceRules.js` decides this. It is a pure function.
- **Office staff.** Verified when the distance (in whole metres) is within `radiusMeters` (300) and the accuracy is within `maxAccuracyMeters` (150). Otherwise the punch is saved and flagged `OUTSIDE_GEOFENCE`, `LOW_ACCURACY` or `NO_LOCATION`. A punch is never blocked because of location.
- **Office network.** Off by default. When on, a request from one of `officeIps` is verified even if GPS failed or was far away. Use it only with a static office IP.
- **Remote staff** (`User.workMode: 'remote'`, changed in User Management with `users.edit`, audited). Always verified. A location is stored if given, but no distance is worked out or stored.
- **A WFH day.** The same as remote staff, for that day only. It is a WFH day when it is a working Saturday, a WFH request was approved, or the superadmin declared it (`services/attendanceWfh.js`).

**Every Saturday is work from home** for everyone, permanently; there is no setting. A Saturday that is a company holiday stays a day off. Because nothing is stored, this also applies to Saturdays that are already past. A WFH request for a Saturday answers 409 `ALREADY_WFH`.

The mode is fixed at check-in. If WFH is allowed after someone checked in, the stored mode and check-in stay as they were, but the day is shown as WFH, is not tagged `unverified`, and the check-out is not located. Someone can explain a flagged punch once, on the same day, with `POST /note`. The result is only known after the punch, so the note comes after it.

Geolocation can be faked on some phones. A verified punch is good evidence, not proof.

## The day
One `AttendanceDay` per person per IST date (unique index). Check-in and check-out are single conditional writes, so double taps and two devices cannot record two. A check-out never crosses midnight.

**Automatic check-out.** A past day (IST) with a check-in and no check-out counts **9 hours** (540 minutes), whatever the check-in time. The day has `autoCheckOut: true`, keeps the `missed_check_out` tag and is never `left_early`. Today stays open until 12:00 AM. Nothing is written and there is no cron job: it is worked out when the day is read, so an approved correction stores a real check-out and replaces it. It also applies on days off and on leave. Every day in `today`, `me`, `team` and `report` carries `autoCheckOut` (true or false).

**The status is never stored.** `getDayStatus` works it out when a day is read, and every view must use it. The first match wins:

| Status | When |
| --- | --- |
| `day_off` | Sunday or a company holiday (`isWorkingDay`). A punch adds `worked_day_off` |
| `on_leave` | An approved, undeleted leave covers the date. Pending leave does not count. Someone can still check in: the day stays leave, keeps its hours and gets `worked_on_leave` |
| `not_tracked` | Before the start date, or before the person's account was created |
| `present` / `wfh` | There is a check-in; `wfh` on a WFH day. Tags: `late` (after `workStart` + grace, to the second), `left_early`, `missed_check_out` (past days, counted as 9 hours), `unverified` |
| `absent` | No check-in on a past day, or today after `workEnd`. A WFH day without a check-in is absent too |
| `not_checked_in_yet` / `upcoming` | Today before `workEnd` / a future day. `wfh_day` marks a planned WFH day |

`loadDays` in `services/attendance.js` fetches the records, the leave and the WFH days for a set of people and dates. Today, My month and the Team view all use it, and so do the reports, so they cannot disagree.

Because statuses are derived, approving or cancelling a leave later changes the day, and changing the working hours also changes how past days are shown.

**Extra time.** Time at the office after `workEnd` is shown separately as `extraMinutes`, for a day and in the totals and the CSV. It is already part of the hours, is for information only and is **never counted as overtime**. Days from home, remote days and automatic check-outs have none. It is worked out when read, never stored.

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
For `attendance.manage` (`services/attendanceReports.js`). One row of totals per person for a month, or for any range `from` to `to` (both included, at most 366 days, years 20xx, not together with `month`), and with `user` that person's days too. A range answers `month: null` with `from` and `to`; a month answers all three. They are the same totals as in My month: `present` includes the WFH days, approved leave later in the month is counted, and hours include work on days off and on leave, and 9 hours for each missed check-out.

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
| `GET /policy` | `attendance.view`; office coordinates, office IPs and your own IP go to the superadmin only |
| `PUT /policy` | superadmin |
| `POST /policy/test` | superadmin. Says what a check-in from here would say, and records nothing. It works while the feature is off, so the pinned location can be checked before going live |

The three `POST` routes for punches and notes share a limit of 10 a minute per person, and sending requests is limited to 20 an hour. Service accounts get 403 everywhere. Errors carry a `code`: `ATTENDANCE_OFF`, `ALREADY_CHECKED_IN`, `NOT_CHECKED_IN`, `ALREADY_CHECKED_OUT`, `NOTE_NOT_ALLOWED`, `OFFICE_REQUIRED`, `START_IN_PAST`, `INVALID_HOURS`, `OFFICE_IPS_REQUIRED`, `PAST_DATE`, `DAY_OFF`, `BEFORE_START`, `ON_LEAVE`, `ALREADY_WFH`, `ALREADY_REQUESTED`, `OUTSIDE_CORRECTION_WINDOW`, `CHECK_IN_REQUIRED`, `INVALID_TIMES`, `SELF_REVIEW`, `REASON_REQUIRED`, `STATUS_CHANGED`, `DAY_CHANGED`, `ALREADY_DECLARED`, `UNKNOWN_PERSON`.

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

The **Team status** tab shows who is available now. It is worked out when read (`services/attendancePresence.js`). The only thing stored is `presence { status, since }` on today's `AttendanceDay`, overwritten on each change, so there is no history of statuses and nothing in the audit log.

The first rule that applies wins:

1. Not checked in today, or checked out: `checked_out`.
2. A chosen status other than `available` (`away`, `on_call`, `in_meeting`, `do_not_disturb`): that status.
3. A scheduled meeting in progress with the person among the internal participants: `in_meeting`. Choosing `available` at or after the meeting's start overrides it until a later meeting starts.
4. Otherwise `available`.

The list holds active people who have `attendance.mark` (superadmins only when checked in), plus anyone else active who checked in today. Service accounts are never listed. It shows name, job role, avatar, status and where the status came from: no times, locations, modes, leave or meeting titles.

| Route | Needs |
|---|---|
| `GET /api/attendance/live` | `attendance.view` |
| `PUT /api/attendance/status` with `{ status }` | `attendance.mark`, checked in and not checked out (otherwise 409 `NOT_CHECKED_IN`); 10 a minute per person. Without `attendance.view` the answer holds your own status only |

**Calendar.** `GET /api/calendar/people` (`calendar.view`) lists active people for the Person filter. `GET /api/calendar/month` and `/day` accept `user=<id>` and then return only meetings that person takes part in or organised. `calendar.view` is now in the code defaults for Admin, Full Time and Intern. As with the attendance permissions, roles already in a database do not change, so grant it in User Management, Manage roles.

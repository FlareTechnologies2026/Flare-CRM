# Expenses: how it works

## Who can do what
- `expenses.view`: see every expense, the category budgets and receipts (company-wide).
- `expenses.create`: add an expense for yourself. The server sets `paidBy` to you.
- `expenses.edit` / `expenses.delete`: change or delete your own expense (as the claimant or the submitter) while it is unsettled.
- `expenses.manage_all`: change or delete anyone's unsettled expense and add expenses for others. It is in no default access level; grant it per user or role.
- Superadmin: everything above, plus category limits, settlement, reopen and the Finance report controls.
- Settled expenses cannot be edited or deleted by anyone. Only the superadmin "reopen" action (reason required, audited) makes one editable again.
- Delete is always a soft delete (`isActive=false`, `deletedAt`, `deletedBy`). Expenses and receipts are never removed.

## Receipts
PDF, JPG or PNG, up to 2 MB, checked by the file's own bytes. Lists never carry receipt data; the file is streamed by `GET /api/expenses/:id/receipt` (login and `expenses.view` required).

## Category limits
Each category has one shared monthly limit (all employees combined, IST calendar month), set by the superadmin on the Budgets tab. A category with no limit is refused, except Snacks, which uses ₹2000 until a limit is saved. A limit of 0 allows nothing.

## Settlement (superadmin)
Expenses tab > Settlements > "Settle expenses…": pick a period, review the preview, tick the payment confirmation and type SETTLE. The server re-checks the expenses, marks exactly those settled in a batch (reference `STL-YYYYMMDD-XXXXXX`) and emails each employee. Repeating the request is harmless. Failed emails can be retried from the batch. Nothing is deleted.

## Finance report schedule
`.github/workflows/expense-finance-report.yml` calls `GET /api/cron/expense-finance-report` with `Authorization: Bearer $CRON_SECRET`.

| Item | Value |
| --- | --- |
| Business time zone | Asia/Kolkata (UTC+5:30, no daylight saving) |
| Report days | 1st (covers 16th to end of last month) and 16th (covers 1st to 15th) |
| Workflow cron | `30 3-7 * * *` UTC = 09:00, 10:00, 11:00, 12:00, 13:00 IST |
| Recipient | `finance@flaretechnologies.in` (constant in `services/expenseFinanceReport.js`) |

GitHub cron is best effort and can start late, so it ticks five times each morning. The server only acts on IST day 1 or 16, claims the period in `ExpenseReportRun` before sending, so a repeat run never sends a second report, and retries a failed send on the next tick. A failed send makes the run go red. Required repository secrets: `APP_URL` and `CRON_SECRET` (the same ones the other schedulers use).

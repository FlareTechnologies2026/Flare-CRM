# dangerous-scripts

Scripts that can change or wipe data. **Nothing in this folder is ever run without the owner's explicit instruction**, and no AI agent runs, imports or `require()`s anything here. To check syntax use `node --check <file>`.

Every script:
- runs only when started directly (`require.main === module`), so importing it does nothing;
- calls `assertSafeToRun()` from `../utils/safeScript.js` first: it refuses when `NODE_ENV=production`, needs `MONGODB_URI` set explicitly in the shell (there is no default, and no `.env` is loaded), and prints the target host and database name (never the credentials);
- writes nothing unless `--apply` is passed (a dry run is the default);
- refuses any host except `localhost` / `127.0.0.1`, and needs both `--confirm-destructive` and `ALLOW_DESTRUCTIVE_SCRIPTS=true`.

| npm script | File | What it does |
|---|---|---|
| `seed:local` | `seed-local.js` | **Wipes 14 collections** and loads demo data (`@example.test` users, random passwords printed once). Local development only. |
| `reset:expense-balances` | `reset-expense-balances.js` | One time: marks every unsettled expense as settled. Do not re-run. |
| `backfill:kpi-sources` | `backfill-kpi-sources.js` | Creates missing `CardCompletion` rows for completed cards. Safe to re-run. |
| `report:orphan-files` | `report-orphan-files.js` | Read only: lists stored files nothing references. Works against any database, never writes. |
| `report:retired-project-data` | `report-retired-project-data.js` | Read only: counts users, roles, cards, boards and other records that still carry data from the removed Projects feature. |

Example (PowerShell), against a local database only:

```powershell
$env:MONGODB_URI = 'mongodb://localhost:27017/flare-crm-dev'
$env:ALLOW_DESTRUCTIVE_SCRIPTS = 'true'
npm run seed:local -- --confirm-destructive           # dry run
npm run seed:local -- --confirm-destructive --apply   # does it
```

The scheduled jobs called by GitHub Actions live in `../scripts/cron/` and are not in this folder.

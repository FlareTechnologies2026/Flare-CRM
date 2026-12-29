# Trello sync

Cards completed on linked Trello boards count in the CRM's KPIs. The sync is one way: the CRM reads Trello and never changes a card. It is **off** unless `TRELLO_SYNC_ENABLED=true`.

## What counts

- A card is done when it is in the board's **Done list** or its **due date is ticked**. The completion time is Trello's own time for that action.
- On time = done on or before the due date. A card without a due date counts as completed but is left out of the on-time rate.
- A card that is moved out of Done and is not ticked (or the other way round) loses its completion, like reopening a CRM card. Deleting or archiving a card, or moving it to a board that isn't linked, keeps it.
- Cards that were already done when the board was linked are never counted. The same goes for cards already in a list when it becomes the Done list.
- Every Trello member on the card who is matched to a CRM user is credited in full. Matching a member later credits their past completions. Removing or changing a match never takes a credit away.

## How it works

| Part | Where |
| --- | --- |
| Trello API calls | `services/trello/client.js` (the key and token are in the query string, so URLs are never logged) |
| Webhook `POST /api/webhooks/trello` | `routes/webhooks.js`: checks the signature, answers 200, then `services/trello/sync.js` `handleEvent` reads the card fresh |
| Nightly repair | `services/trello/scheduler.js` runs `services/trello/sync.js` `reconcile` inside the app at 23:45 IST. Also **Sync now** in Settings and `GET /api/cron/trello-sync`. Idempotent |
| Linking and matching | `services/trello/links.js`, `/api/integrations/trello`, superadmin only |
| Completions | `CardCompletion` rows with `source: 'trello'`, `board: null` and the board link's `client` at that time |
| Open and overdue work | `TrelloCard`, a mirror that the sync rebuilds. Read only through `services/trello/openCards.js` |

If a completion was missed and Trello has no record of when it happened, the card's last activity is used and the row is marked `trello.backfilled: true`.

The nightly repair needs no setup: it runs in production whenever the sync is on. If a board has a problem it tries again after 10 minutes, up to 3 times. If the server was down at 23:45, it runs about a minute after the server is back. The result is in the app's logs (`[trello-scheduler]`), and a board's last error is shown in **Settings → Trello**.

Trello work is included in the KPI metrics, client KPIs, client monthly reports, the dashboard, Team and Reports → Delivery. The **Cards** CSV export and the Boards page cover CRM boards only.

## Setup

1. At trello.com/power-ups/admin create an app, then generate an **API key**, note its **secret**, and authorise a **token** with an account that can see the boards. Webhooks stop if that account loses access or the token is revoked.
2. Set on the server (see `backend/.env.example`): `TRELLO_API_KEY`, `TRELLO_API_SECRET`, `TRELLO_API_TOKEN`, `TRELLO_WEBHOOK_URL` (`https://<backend>/api/webhooks/trello`), then `TRELLO_SYNC_ENABLED=true`. In production the server refuses to start if one is missing.
3. Deploy and restart once, so that the new indexes build.
4. In **Settings → Trello** link each board, choose its Done list, and match the members.
5. Move a test card into Done and check that it appears in that person's KPI records within a minute.

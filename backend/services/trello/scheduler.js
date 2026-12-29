// Runs the nightly Trello repair from inside the app, at 23:45 IST: before the KPI periods close at 00:30 IST. It
// replaces the GitHub Actions cron. Webhooks keep the CRM live during the day; this repairs anything they missed.
//
// Importing this file does nothing: the server calls start() once the database is connected. Every board stores when it
// was last synced, so a night missed because the server was down or restarting is made up soon after it is back.
// reconcile() is idempotent and a call during a run joins that run, so Sync now, /api/cron/trello-sync and this can overlap.
const TrelloBoardLink = require('../../models/TrelloBoardLink');
const { todayKey, istDayRange } = require('../../utils/istDate');
const sync = require('./sync');

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const SYNC_AT_MINUTE = 23 * 60 + 45; // minutes after midnight IST
const TICK_MS = MINUTE_MS;
const RETRY_MS = 10 * MINUTE_MS;
const MAX_ATTEMPTS = 3; // 23:45, 23:55 and 00:05, all before the KPI periods close

const freshState = (slot = null) => ({ slot, attempts: 0, retryAt: 0, done: false });

let timer = null;
let running = false;
let state = freshState();

// The most recent 23:45 IST at or before `now`
function lastSlot(now) {
  const today = istDayRange(todayKey(now)).start.getTime() + SYNC_AT_MINUTE * MINUTE_MS;
  return new Date(now.getTime() >= today ? today : today - DAY_MS);
}

const boardsWaiting = (slot) => TrelloBoardLink.exists({ active: true, lastSyncAt: { $not: { $gte: slot } } });

async function tick(now = new Date()) {
  if (running) return;
  const slot = lastSlot(now);
  if (state.slot !== slot.getTime()) state = freshState(slot.getTime());
  if (state.done || now.getTime() < state.retryAt) return;

  running = true;
  let problem = null;
  try {
    // A retry skips this check: a board that failed was still stamped as synced
    if (state.attempts === 0 && !(await boardsWaiting(slot))) {
      state.done = true;
      return;
    }
    const r = await sync.reconcile();
    if (r.boardsWithProblems) problem = `${r.boardsWithProblems} of ${r.boards} board(s) had problems`;
    else console.log(`[trello-scheduler] Synced ${r.boards} board(s): ${r.recorded} recorded, ${r.reopened} reopened`);
  } catch (err) {
    problem = sync.shortError(err);
  } finally {
    running = false;
  }

  state.attempts += 1;
  state.done = !problem || state.attempts >= MAX_ATTEMPTS;
  state.retryAt = now.getTime() + RETRY_MS;
  if (problem) console.error(`[trello-scheduler] ${problem} (attempt ${state.attempts} of ${MAX_ATTEMPTS})`);
}

// Production only, and only while the sync itself is switched on
const enabled = (env = process.env) => env.NODE_ENV === 'production' && env.TRELLO_SYNC_ENABLED === 'true';

function start() {
  if (timer || !enabled()) return false;
  timer = setInterval(tick, TICK_MS);
  timer.unref(); // never keeps the process alive on shutdown
  console.log('[trello-scheduler] Started (daily at 23:45 IST)');
  return true;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  state = freshState();
}

module.exports = { start, stop, tick, enabled, lastSlot, RETRY_MS, MAX_ATTEMPTS };

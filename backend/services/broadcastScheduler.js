const broadcasts = require('./broadcasts');

// In-process scheduler for broadcasts. It replaces the GitHub Actions cron, which GitHub ran only a few times a day
// (scheduled workflows are best-effort and heavily delayed), so scheduled broadcasts went out hours late.
//
// Importing this file does nothing: the server calls start() once the database is connected. processDue() is
// lease-based and stateless, so overlapping ticks, several app instances, a manual call to /api/cron/broadcasts or a
// restart can never send an email twice; a tick that is still running is simply not started again.
const TICK_MS = 60_000;

let timer = null;
let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    const { handled } = await broadcasts.processDue();
    if (handled.length) console.log(`[broadcast-scheduler] Processed ${handled.length} broadcast(s)`);
  } catch (err) {
    console.error('[broadcast-scheduler] Tick failed:', err.message);
  } finally {
    running = false;
  }
}

// Runs in production unless BROADCAST_SCHEDULER=off; elsewhere only with BROADCAST_SCHEDULER=on (never in tests).
function enabled(env = process.env) {
  if (env.BROADCAST_SCHEDULER === 'off') return false;
  return env.NODE_ENV === 'production' || env.BROADCAST_SCHEDULER === 'on';
}

function start() {
  if (timer || !enabled()) return false;
  timer = setInterval(tick, TICK_MS);
  timer.unref(); // never keeps the process alive on shutdown
  tick(); // catch up immediately after a deploy or restart
  console.log('[broadcast-scheduler] Started (every 60 s)');
  return true;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, tick, enabled, TICK_MS };

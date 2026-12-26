// Server entry point: database setup, snow refresh, HTTP listen, and graceful shutdown.

import { openDatabase } from './lib/db.js';
import { seedDatabase } from './seed.js';
import { createApp } from './app.js';
import { startRateLimitCleanup } from './lib/apiAccess.js';
import { recalculateAllWaitStates } from './lib/forecast.js';
import { recomputeAllOperatingStates } from './lib/liftStatus.js';
import { triggerSnowRefresh } from './lib/snow.js';
import { RUNS_SYNC_MINUTES, syncAllResortRuns } from './lib/runs.js';

const port = Number(process.env.PORT) || 3000;

// openDatabase() selects Turso/libSQL when TURSO_DATABASE_URL and
// TURSO_AUTH_TOKEN are present, otherwise the local SQLite file.
const db = await openDatabase();
const dbLabel = db.target || process.env.DATABASE_PATH || './data/vrtiq.db';

if (process.env.AUTO_SEED !== 'false') {
  const summary = await seedDatabase(db);
  console.log(`[vrtiq] database ready: ${summary.resorts.length} resorts, ${summary.lifts} lifts, ${summary.wait_states} wait states`);
}

const app = createApp({ db });
startRateLimitCleanup();
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[vrtiq] server listening on http://localhost:${port} (${process.env.NODE_ENV || 'development'})`);
  console.log('[vrtiq] database:', dbLabel);
});

// Fetch live snow conditions from the public weather API on start and every
// 30 minutes. Each refresh also recalculates lift predictions with the new data.
triggerSnowRefresh(db, { force: true }).then((results) => {
  if (!results || results.length === 0) return;
  const updated = results.filter((item) => item.updated).length;
  console.log(`[vrtiq] snow data refreshed from the weather API for ${updated}/${results.length} resorts`);
}).catch(() => {});
const snowCron = setInterval(() => { triggerSnowRefresh(db).catch(() => {}); }, 30 * 60_000);
snowCron.unref();

// Scrape open runs from resort trail report pages on start and every 15
// minutes. The work stays on the server, so phones make no extra requests.
const refreshRuns = () => syncAllResortRuns(db, { now: new Date() }).then((results) => {
  if (!results || results.length === 0) return;
  const updated = results.filter((item) => item.ok).length;
  console.log(`[vrtiq] runs refreshed from resort websites for ${updated}/${results.length} resorts`);
}).catch(() => {});
refreshRuns();
const runsCron = setInterval(() => { refreshRuns(); }, RUNS_SYNC_MINUTES * 60_000);
runsCron.unref();

// Scheduled cron tick: refresh phone-motion lift status and recalculate every
// lift so the 15-minute staleness cutoff moves lifts from live -> blended ->
// predictive forecast even without traffic.
const cron = setInterval(async () => {
  try {
    const now = new Date();
    await recomputeAllOperatingStates(db, { now });
    await recalculateAllWaitStates(db, { now });
  } catch (error) {
    console.error('[vrtiq] scheduled recalc failed:', error.message);
  }
}, 60_000);
cron.unref();

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(cron);
  clearInterval(snowCron);
  clearInterval(runsCron);
  console.log(`[vrtiq] ${signal} received, closing server...`);
  server.close(async () => {
    try { await db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => console.error('[vrtiq] unhandled rejection:', reason));

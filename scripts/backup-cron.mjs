// Scheduled maintenance for the Cloudflare backup, run by GitHub Actions.
// Uses the shared Turso database directly so the work has no Worker subrequest
// limit. Mirrors Render's background jobs on a 5-minute cadence.

import { openDatabase, all } from '../backend/server/lib/db.js';
import { recalculateAllWaitStates } from '../backend/server/lib/forecast.js';
import { recomputeAllOperatingStates } from '../backend/server/lib/liftStatus.js';
import { triggerSnowRefresh } from '../backend/server/lib/snow.js';
import { RUNS_SYNC_MINUTES, syncAllResortRuns } from '../backend/server/lib/runs.js';

const startedAt = Date.now();
const now = new Date();
// Apply pending migrations here too, so the backup keeps working when Render
// is suspended before it can run them. Migrations are additive and tracked in
// schema_migrations, so Render can still start normally later.
const db = await openDatabase({ runMigrations: true });

try {
  const snow = await triggerSnowRefresh(db, { now });
  const snowUpdated = snow.filter((item) => item.updated).length;

  const feedResorts = await all(
    db,
    "SELECT runs_synced_at FROM resorts WHERE is_active = 1 AND runs_feed_type != 'manual' AND runs_feed_url IS NOT NULL AND runs_feed_url != ''"
  );
  const runsStale = feedResorts.some((row) => {
    const syncedMs = Date.parse(row.runs_synced_at || '');
    return !Number.isFinite(syncedMs) || now.getTime() - syncedMs >= RUNS_SYNC_MINUTES * 60_000;
  });
  let runsSynced = 0;
  if (runsStale) {
    const results = await syncAllResortRuns(db, { now });
    runsSynced = results.filter((item) => item.ok).length;
  }

  await recomputeAllOperatingStates(db, { now });
  const states = await recalculateAllWaitStates(db, { now });

  console.log(JSON.stringify({
    ok: true,
    at: now.toISOString(),
    snow_resorts: snow.length,
    snow_updated: snowUpdated,
    runs_synced: runsSynced,
    wait_states: states.length,
    seconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
  }));
} finally {
  try {
    await db.close();
  } catch {
    // Ignore close errors after the work finishes.
  }
}

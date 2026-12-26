// Cloudflare Worker entry for the backup API.
//
// It runs the same Express app as Render through the cloudflare:node adapter,
// connects to the shared production Turso database, and keeps wait states,
// snow, and resort runs fresh with Cron Triggers while Render is unavailable.

import { httpServerHandler } from 'cloudflare:node';
import { createClient } from '@libsql/client/web';
import { createApp } from '../server/app.js';
import { recalculateAllWaitStates } from '../server/lib/forecast.js';
import { recomputeAllOperatingStates } from '../server/lib/liftStatus.js';
import { triggerSnowRefresh } from '../server/lib/snow.js';
import { syncAllResortRuns } from '../server/lib/runs.js';

const PORT = 3000;
const RUNS_SYNC_CRON = '*/15 * * * *';

const tursoUrl = String(process.env.TURSO_DATABASE_URL || '').trim();
const tursoToken = String(process.env.TURSO_AUTH_TOKEN || '').trim();
const jwtSecret = String(process.env.JWT_SECRET || '').trim();
// Keep module startup safe during Cloudflare's upload validation, which runs
// before the first deployment has any secrets. Requests return 503 until the
// secrets exist; Wrangler sets them right after the first deploy.
const configured = Boolean(tursoUrl && tursoToken && jwtSecret);

const client = createClient({
  url: tursoUrl || 'libsql://not-configured.invalid',
  authToken: tursoToken || 'not-configured',
});
const db = {
  dialect: 'libsql',
  client,
  target: tursoUrl || 'libsql://not-configured.invalid',
  close: () => Promise.resolve(client.close()),
};

const app = createApp({
  db,
  serveStatic: false,
  compressJson: false,
  jwtSecret: jwtSecret || 'not-configured',
});
app.listen(PORT);
const nodeHandler = httpServerHandler({ port: PORT });

function notConfiguredResponse() {
  return new Response(JSON.stringify({ error: 'Backup API is not configured.' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function runScheduled(controller) {
  const now = new Date(Number(controller?.scheduledTime) || Date.now());
  const cron = String(controller?.cron || '');
  const minute = now.getUTCMinutes();

  if (cron === RUNS_SYNC_CRON) {
    try {
      await syncAllResortRuns(db, { now });
    } catch (error) {
      console.error('[vrtiq-backup] run sync failed:', error?.message || error);
    }
    if (minute % 30 === 0) {
      try {
        await triggerSnowRefresh(db);
      } catch (error) {
        console.error('[vrtiq-backup] snow refresh failed:', error?.message || error);
      }
    }
  } else if (minute % 15 === 0) {
    // The 15-minute trigger does the recalculation for these minutes.
    return;
  }

  try {
    await recomputeAllOperatingStates(db, { now });
    await recalculateAllWaitStates(db, { now });
  } catch (error) {
    console.error('[vrtiq-backup] scheduled recalculation failed:', error?.message || error);
  }
}

export default {
  ...nodeHandler,
  fetch(request, env, ctx) {
    if (!configured) return notConfiguredResponse();
    return nodeHandler.fetch(request, env, ctx);
  },
  scheduled(controller) {
    if (!configured) return undefined;
    return runScheduled(controller);
  },
};

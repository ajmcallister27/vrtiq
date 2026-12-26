// Cloudflare Worker entry for the backup API.
//
// It runs the same Express app as Render through the cloudflare:node adapter
// and connects to the shared production Turso database. Workers Free allows
// only 50 outbound subrequests per invocation, so background work is split:
// each minute recalculates two lifts, and every 5 minutes refreshes snow for
// one resort. A slower GitHub Actions job handles migrations, full snow
// history, and resort run sync.

import { AsyncLocalStorage } from 'node:async_hooks';
import { httpServerHandler } from 'cloudflare:node';
import { createClient } from '@libsql/client/web';
import { createApp } from '../server/app.js';
import { all, get } from '../server/lib/db.js';
import { recalculateLiftWaitState } from '../server/lib/forecast.js';
import { updateLiftOperatingState } from '../server/lib/liftStatus.js';
import { fetchSnowFromApi } from '../server/lib/snow.js';
import { nowIso, uuid } from '../server/lib/util.js';

const PORT = 3000;
const SNOW_CRON = '*/5 * * * *';
const LIFTS_PER_TICK = 2;
const SNOW_ROTATION_MS = 5 * 60_000;

const tursoUrl = String(process.env.TURSO_DATABASE_URL || '').trim();
const tursoToken = String(process.env.TURSO_AUTH_TOKEN || '').trim();
const jwtSecret = String(process.env.JWT_SECRET || '').trim();
// Keep module startup safe during Cloudflare's upload validation, which runs
// before the first deployment has any secrets. Requests return 503 until the
// secrets exist; Wrangler sets them right after the first deploy.
const configured = Boolean(tursoUrl && tursoToken && jwtSecret);

// A libSQL HTTP client keeps request-scoped promises and stream state, so it
// must not be shared across Worker requests on a warm isolate. Each request
// and each scheduled invocation gets its own client, exposed to the shared
// Express app through AsyncLocalStorage.
const requestStore = new AsyncLocalStorage();

const clientProxy = {
  execute(...args) {
    const client = requestStore.getStore()?.client;
    if (!client) return Promise.reject(new Error('No request-scoped database client.'));
    return client.execute(...args);
  },
  batch(...args) {
    const client = requestStore.getStore()?.client;
    if (!client) return Promise.reject(new Error('No request-scoped database client.'));
    return client.batch(...args);
  },
  transaction(...args) {
    const client = requestStore.getStore()?.client;
    if (!client) return Promise.reject(new Error('No request-scoped database client.'));
    return client.transaction(...args);
  },
  executeMultiple(...args) {
    const client = requestStore.getStore()?.client;
    if (!client) return Promise.reject(new Error('No request-scoped database client.'));
    return client.executeMultiple(...args);
  },
  close() {
    return undefined;
  },
};

const db = {
  dialect: 'libsql',
  client: clientProxy,
  target: tursoUrl || 'libsql://not-configured.invalid',
  close: () => Promise.resolve(),
};

const app = createApp({
  db,
  serveStatic: false,
  compressJson: false,
  backgroundSnowRefresh: false,
  inlineWaitRecalculation: false,
  observationBatchLimit: 4,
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

function arg(value) {
  return value === undefined ? null : value;
}

// Recalculate two lifts per minute. With about 22 lifts, each lift refreshes
// every 11 minutes, inside the 15-minute staleness cutoff, and stays below
// the 50-subrequest limit.
async function refreshLiftSlice(now) {
  const rows = await all(db, 'SELECT id FROM lifts ORDER BY id');
  if (rows.length === 0) return;
  const sliceCount = Math.ceil(rows.length / LIFTS_PER_TICK);
  const slice = Math.floor(now.getTime() / 60_000) % sliceCount;
  const selected = rows.slice(slice * LIFTS_PER_TICK, (slice + 1) * LIFTS_PER_TICK);
  for (const row of selected) {
    await updateLiftOperatingState(db, row.id, { now });
    await recalculateLiftWaitState(db, row.id, { now });
  }
  console.log(`[vrtiq-backup] refreshed ${selected.length} lifts (slice ${slice}/${sliceCount})`);
}

// Refresh snow for one resort per 5-minute slot, rotating through all active
// resorts. History and current rows are written in one batched request.
async function refreshSnowSlot(now) {
  const resorts = await all(db, 'SELECT * FROM resorts WHERE is_active = 1 ORDER BY id');
  if (resorts.length === 0) return;
  const slot = Math.floor(now.getTime() / SNOW_ROTATION_MS) % resorts.length;
  const resort = resorts[slot];
  const latest = await get(
    db,
    'SELECT * FROM snow_conditions WHERE resort_id = ? ORDER BY recorded_date DESC, created_at DESC LIMIT 1',
    resort.id
  );
  let record;
  try {
    record = await fetchSnowFromApi(resort, {
      fetchImpl: globalThis.fetch,
      now,
      fallbackBaseDepth: latest?.base_depth_inches ?? 0,
    });
  } catch (error) {
    console.error(`[vrtiq-backup] snow refresh failed for ${resort.id}:`, error?.message || error);
    return;
  }

  const existingRows = await all(
    db,
    'SELECT id, recorded_date FROM snow_conditions WHERE resort_id = ?',
    resort.id
  );
  const existingByDate = new Map(existingRows.map((row) => [String(row.recorded_date), row.id]));
  const recordsByDate = new Map();
  for (const item of Array.isArray(record.history) ? record.history : []) {
    if (item?.recorded_date) recordsByDate.set(String(item.recorded_date), item);
  }
  if (record.recorded_date) recordsByDate.set(String(record.recorded_date), record);

  const createdAt = nowIso(now);
  const statements = [];
  for (const [date, item] of recordsByDate) {
    const forecastJson = JSON.stringify(item.forecast || []);
    const existingId = existingByDate.get(date);
    if (existingId) {
      statements.push({
        sql: `UPDATE snow_conditions
                SET new_snow_24h_inches = ?, base_depth_inches = ?, surface_condition = ?, wind_mph = ?, demand_multiplier = ?,
                    source = ?, weather_code = ?, temperature_f = ?, forecast_json = ?, fetched_at = ?
              WHERE id = ?`,
        args: [
          arg(item.new_snow_24h_inches),
          arg(item.base_depth_inches),
          arg(item.surface_condition),
          arg(item.wind_mph),
          arg(item.demand_multiplier),
          arg(item.source),
          arg(item.weather_code),
          arg(item.temperature_f),
          forecastJson,
          arg(item.fetched_at),
          existingId,
        ],
      });
    } else {
      statements.push({
        sql: `INSERT INTO snow_conditions
                (id, resort_id, recorded_date, new_snow_24h_inches, base_depth_inches, surface_condition, wind_mph,
                 demand_multiplier, created_at, source, weather_code, temperature_f, forecast_json, fetched_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          uuid(),
          resort.id,
          date,
          arg(item.new_snow_24h_inches),
          arg(item.base_depth_inches),
          arg(item.surface_condition),
          arg(item.wind_mph),
          arg(item.demand_multiplier),
          createdAt,
          arg(item.source),
          arg(item.weather_code),
          arg(item.temperature_f),
          forecastJson,
          arg(item.fetched_at),
        ],
      });
    }
  }
  if (statements.length > 0) {
    await db.client.batch(statements);
  }
  console.log(`[vrtiq-backup] refreshed snow for ${resort.id} (${statements.length} rows)`);
}

async function runScheduled(controller) {
  if (!configured) return;
  const now = new Date(Number(controller?.scheduledTime) || Date.now());
  const cron = String(controller?.cron || '');
  const client = createClient({ url: tursoUrl, authToken: tursoToken });
  try {
    await requestStore.run({ client }, async () => {
      if (cron === SNOW_CRON) {
        await refreshSnowSlot(now);
      } else {
        await refreshLiftSlice(now);
      }
    });
  } finally {
    try {
      client.close();
    } catch {
      // The invocation is done; ignore close errors.
    }
  }
}

export default {
  ...nodeHandler,
  async fetch(request, env, ctx) {
    if (!configured) return notConfiguredResponse();
    const client = createClient({ url: tursoUrl, authToken: tursoToken });
    try {
      return await requestStore.run({ client }, () => nodeHandler.fetch(request, env, ctx));
    } finally {
      try {
        client.close();
      } catch {
        // The request is done; ignore close errors.
      }
    }
  },
  scheduled(controller) {
    return runScheduled(controller);
  },
};

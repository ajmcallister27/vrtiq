// Cloudflare Worker entry for the backup API.
//
// It runs the same Express app as Render through the cloudflare:node adapter
// and connects to the shared production Turso database. Render's background
// jobs and inline recalculation stay off here: Workers Free allows only 50
// outbound subrequests per invocation, and the GitHub Actions backup cron
// keeps wait states, snow, and resort runs fresh on the shared database.

import { AsyncLocalStorage } from 'node:async_hooks';
import { httpServerHandler } from 'cloudflare:node';
import { createClient } from '@libsql/client/web';
import { createApp } from '../server/app.js';

const PORT = 3000;

const tursoUrl = String(process.env.TURSO_DATABASE_URL || '').trim();
const tursoToken = String(process.env.TURSO_AUTH_TOKEN || '').trim();
const jwtSecret = String(process.env.JWT_SECRET || '').trim();
// Keep module startup safe during Cloudflare's upload validation, which runs
// before the first deployment has any secrets. Requests return 503 until the
// secrets exist; Wrangler sets them right after the first deploy.
const configured = Boolean(tursoUrl && tursoToken && jwtSecret);

// A libSQL HTTP client keeps request-scoped promises and stream state, so it
// must not be shared across Worker requests on a warm isolate. Each fetch gets
// its own client, exposed to the shared Express app through AsyncLocalStorage.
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
};

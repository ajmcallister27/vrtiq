// Cloudflare Worker entry for the backup API.
//
// It runs the same Express app as Render through the cloudflare:node adapter
// and connects to the shared production Turso database. Render's background
// jobs and inline recalculation stay off here: Workers Free allows only 50
// outbound subrequests per invocation, and the GitHub Actions backup cron
// keeps wait states, snow, and resort runs fresh on the shared database.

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
  fetch(request, env, ctx) {
    if (!configured) return notConfiguredResponse();
    return nodeHandler.fetch(request, env, ctx);
  },
};

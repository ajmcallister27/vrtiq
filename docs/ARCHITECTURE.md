# Architecture

vrtIQ has three deployable parts. They share one API contract and one visual brand.

```text
GitHub Pages (https://vrtiq.com)
  /                 landing/index.html   static landing page
  /blog/            generated from content/blog/*.md
  local guides      /alpental-lift-wait-times.html, /summit-at-snoqualmie-lift-wait-times.html
  /app/             React app built with base /app/

Render (https://vrtiq.onrender.com)  [primary API]
  /                 React app built with base /, served from backend/dist/
  /api/v1/*         Express API
  /health/*         health checks

Cloudflare Workers (https://vrtiq-api.vrtiq-backup.workers.dev)  [backup API]
  /api/v1/*         Same Express API via cloudflare:node
  /health/*         health checks
  Cron every minute  recalculate two lifts on a rotating slice
  Cron every 5 min   refresh snow for one resort, rotating through resorts

GitHub Actions (Refresh backup data, scheduled + manual)
  migrations, full snow history, run sync, full wait recalculation

Shared data: Turso (libsql) production database, used by Render and the Worker

Native shells (Capacitor)
  android/, ios/    load the built web app from the device, call Render API
```

## Landing site and content

`landing/` is plain HTML, CSS, and a few small scripts. There is no framework and no root service worker. `landing/registerSW.js` removes an old worker left by earlier versions and preserves the app worker and voice cache under `/app/`.

`scripts/build-content.mjs` reads Markdown from `content/blog/`, the local guide table, and `content/docs.md`, then writes static blog and guide pages plus `backend/private/docs.json`. It also updates the blog teaser between `<!-- journal:start -->` and `<!-- journal:end -->` in `landing/index.html`. Never edit generated pages under `landing/blog/`, `landing/alpental-lift-wait-times.html`, `landing/summit-at-snoqualmie-lift-wait-times.html`, `backend/private/docs.json`, `landing/404.html`, `landing/sitemap.xml`, `landing/robots.txt`, or `landing/feed.xml` by hand. Edit `content/`, the guide table, or the generator and run `npm run build:content`. Public `/docs/`, `/openapi.json`, `/llms.txt`, and `/llms-full.txt` are retired and return a noindex 404.

`scripts/build-landing.mjs` first runs the content build, then builds the React app with `VITE_APP_BASE=/app/`, copies it to `landing/app/`, and writes route copies such as `landing/app/lifts/index.html`. Each route copy has its own title, description, robots rule, and canonical URL. The build uses `VITE_API_BASE_URL=https://vrtiq.onrender.com/api/v1` and `VITE_API_BACKUP_URL=https://vrtiq-api.vrtiq-backup.workers.dev/api/v1` by default.

## Web app

`src/main.jsx` is the entry point:

1. `installPreviewStorage()` replaces `localStorage` with an in-memory store when the page is `/app/?preview=1`, so preview changes never touch real settings.
2. The theme boot script runs before React paints so light or dark mode does not flash.
3. React mounts under providers in `src/App.jsx`:
   - `ThemeProvider` stores light/dark mode.
   - `ToastProvider` shows short messages.
   - `AuthProvider` stores the staff token for admin routes.
   - `DeviceConditionsProvider` owns offline, battery, audio, voice, queued reports, and connectivity.
   - `TrackingProvider` owns location samples and the lift-phase state machine.
4. `AppFrame` adds shared chrome, lazy routes, per-route SEO (`usePageSeo`), the anonymous presence heartbeat, and the preview message bridge.
5. The service worker is registered manually unless the page is in preview mode.

### Routes

| Route | Bundle | Indexed | Purpose |
| --- | --- | --- | --- |
| `/` | Core | Yes, canonical `/app/` | At a glance |
| `/lifts` | Lazy | No | Full board and controls |
| `/privacy`, `/contact` | Lazy | No, canonical landing pages | In-app policy and contact |
| `/admin/*` | Lazy | No, nofollow | Staff pages |
| `/login` | Core | No, nofollow | Staff sign in |
| `/glance` | Redirects to `/` | No | Old bookmark |
| Unknown | Lazy | No | NotFound message |

### State and offline data

The browser stores small preferences in `localStorage`: theme, resorts, pins, goal, onboarding mode, voice choice, notification switch, and audio switch. `src/lib/offlineStore.js` uses IndexedDB, with a `localStorage` fallback, for two larger things:

- Board snapshots keyed by sorted resort IDs, plus a "latest board" snapshot.
- Pending wait observations. Each queued record gets a stable `local_id` that is sent as `client_observation_id`, so a retry after a lost reply is deduplicated on the server.

`DeviceConditionsProvider` flushes queued reports in batches of up to 500. Reports wait when the app is offline or in battery saver.

### Timers and battery

Use `startVisibleTimer` for repeating work. It stops the interval while the page is hidden and starts it again on return. Timers that refresh the board slow down when battery saver or a low-data connection is active. Automatic voice loading, voice cue prefetch, and observation flushing pause in battery saver. Bottom refresh, presence, and voice work never runs from a hidden page.

### Two-line lifts

A lift with `queue_mode = 'dual'` has a left line and a right line. Left and right are from the rider's view skiing toward the bottom of the lift (facing downhill); the API sends `side_view: 'skiing_toward_lift'` and a plain side hint, and the app, voice cues, and notifications repeat it. `src/lib/geofence.js` classifies each existing location sample against the downhill lift axis (top-unload centroid toward chair-load centroid), with a 1.5 m center deadband, and locks the first clear side for the queue visit. No extra polling or sensors are added. `queue_side` (left or right) rides on the anonymous wait observation. The server rejects a side on a single-line lift and rejects unknown side names.

`recalculateLiftWaitState` in `backend/server/lib/forecast.js` computes a side state for each line with the normal wait rules and stores them as JSON in `lift_wait_states.queue_sides`. Whole-lift RFID readings are excluded from side waits. `backend/server/lib/routing.js` expands a dual lift into two candidates at half capacity, uses `routing_recommendations.queue_side` for active rider counts, and hides `primary.queue_side` when the effective waits differ by less than one minute. Old rows without a side are split evenly across both lines. Admin lift edits expose the queue mode, and the board returns `queue_mode`, `queue.sides`, and the downhill-view side hint.

### Open runs and lifts from resort websites

`backend/server/lib/runs.js` scrapes the public trail report for each configured mountain. The Summit at Snoqualmie report page loads its trail data from the site's public ReportPal endpoint; the scraper reads the page, finds the resort code in its metadata, fetches the report, and stores every run in `resort_runs` (migration `012_resort_runs.sql`) and every lift in `resort_lifts` (migration `014_resort_lifts_and_magic_carpet.sql`). Stored run fields include name, kind, status, difficulty, grooming, night status, snowmaking, uphill status, type, length, comment, features, and a JSON `details` object for any other fields the resort publishes. Stored lift fields include name, type, status, capacity, icons, features, comment, area, and a JSON `details` object. Source URL, area name, last sync time, and last error live on `resorts`.

ReportPal does not publish a lift-to-run mapping. `backend/server/lib/liftRuns.js` holds the curated Summit trail-map mapping and writes `served_lift_keys` on each run. Each scraped lift is matched to an existing app lift by normalized name or alias; missing lifts are created with `magic_carpet` or another supported type, automatic map zones, and starter wait curves. `backend/server/lib/liftFacts.js` holds published Summit lift facts (type, vertical rise, ride time, uphill capacity, and verified flat-exit notes). Seed data, new scraped lifts, and migration `015_lift_facts_and_ride_times.sql` use these facts instead of generic defaults. `backend/server/lib/liftDefaults.js` holds the shared lift defaults, type inference, curve generator, and zone placement. Existing lift status is left to operator and phone-motion rules; new lifts start from the resort website status.

The server starts a sync on boot and repeats every 15 minutes. Admin edits set the source and area, and `POST /api/v1/admin/resorts/:id/runs/sync` refreshes one mountain on demand. A failed sync keeps the last good runs and lifts. Staff can also add runs by hand (`POST /api/v1/admin/resorts/:id/runs`) and edit or delete any run (`PUT` and `DELETE /api/v1/admin/runs/:id`) from the mountain admin page (`src/components/AdminRunsSection.jsx`). Migration `016_manual_runs.sql` adds `source` (`reportpal` or `manual`) and `served_lift_ids` to `resort_runs`. Website runs use `served_lift_keys`; staff runs use editable `served_lift_ids`. A website sync keeps `manual` runs, adopts a manual run that has the same name as a website run (clearing its staff lift links), and leaves website lift links and runs in place. `buildBoard` includes the saved `runs` report and attaches `runs_served` (matched by website lift key or by `served_lift_ids`) and `report_lift` to each lift, so `src/components/RunReport.jsx` and the compact `src/components/LiftCard.jsx` render without any new phone requests or timers.

### Voice

`src/lib/neuralVoice.js` talks to `src/lib/kokoroWorker.js`, which runs Kokoro-82M through ONNX Runtime WASM. Model files live under `public/voice/`. The worker chunk is excluded from the PWA precache and cached on first use. The main app still works if voices are unavailable, because device speech is the fallback.

## API access control

Data and ingest routes are closed to anonymous callers. Three credentials open them:

1. **First-party app session:** the rider app (`src/api/client.js`) and landing page (`landing/app.js`) call `POST /api/v1/app/session`. The server checks the `Origin` header against the first-party allowlist (same-origin requests, `*.vrtiq.com`, `vrtiq.onrender.com`, `vrtiq-api.vrtiq-backup.workers.dev`, Capacitor local origins, localhost/127.0.0.1, and optional `APP_SESSION_ALLOWED_ORIGINS`), rate limits by IP, and returns a 30-minute JWT with audience `vrtiq-app` (`VRTIQ_APP_TOKEN_TTL_SECONDS` changes the lifetime). Clients send it as `X-Vrtiq-App-Token` and retry once after a 401 `app_token_invalid`. The browser caches it in sessionStorage; the landing page keeps it in memory.
2. **Issued API key:** a super admin creates a client on `/admin/accounts` (`POST /api/v1/admin/api-keys`). The raw key (`vrtiq_live_<48 hex>`) is shown once; only its SHA-256 hash is stored in `api_clients`. Each client has a plan, `read` and/or `ingest` scope, per-minute limit, optional expiry, and revoke state. Clients send `X-API-Key`.
3. **Staff bearer token:** signed-in staff may call data and ingest routes with their normal `Authorization: Bearer` token.

`backend/server/lib/apiAccess.js` holds the gate, Origin allowlist, and in-memory rate limiter. `lib/apiKeys.js` holds key creation, lookup, and revoke. A token without the right scope gets `403`; a missing, revoked, or expired credential gets `401`. The contact form and per-resort RFID throughput route are separate. Every `/api/v1` response carries `X-Robots-Tag: noindex, nofollow`.

This gate stops open scraping and third-party clients. It is not a per-user paywall, because a browser app must be able to obtain its own short-lived token and the token travels in the browser. Hard per-user access control needs rider accounts or a paid app session in a later project. That is why issued keys are the piece aimed at future paid API plans.

Public docs are not published. `backend/private/docs.json` holds the Markdown, rendered HTML, and OpenAPI 3.1 spec; only a super admin can read it via `GET /api/v1/admin/docs` (UI at `/admin/docs`). Files under `landing/` never include private docs, OpenAPI, or keys.

## API

`backend/server/app.js` builds the Express app:

1. Helmet headers with cross-origin resource sharing allowed for the public app.
2. CORS restricted to `vrtiq.com`, its subdomains, the Render host, the Cloudflare backup host, Capacitor origins, and local development origins.
3. JSON body parsing with a 2 MB limit.
4. Gzip for JSON responses of 1 KB or more.
5. Health checks at `/health`, `/health/live`, and `/health/ready`.
6. Attach-user middleware, then routers: `/api/v1/auth`, `/api/v1/admin`, `/api/v1`.
7. Unknown API routes return JSON 404 with `X-Robots-Tag: noindex, nofollow`. Retired `/docs`, `/openapi.json`, `/llms.txt`, and `/llms-full.txt` return a noindex 404 on both hosts.
8. Built static files are served when `serveStatic` is on, with an `index.html` fallback for client routes. When `serveStatic` is off, public blog and guide paths redirect to `https://vrtiq.com`.
9. One error handler turns thrown errors into JSON with an HTTP status and hides internal errors in production.

### Public API flow

- **Board:** `buildBoard` loads resort rows, then fetches lifts, snow, and wait states in parallel per resort. Resorts are built in parallel while caller order is preserved. Each lift card includes operating state, current wait, forecast arrival wait, confidence, and snow details.
- **Observations:** `zeroPiiIngestMiddleware` strips unknown and personal fields, then `processObservationBatch` validates each item, writes an anonymized audit row, inserts valid queue observations, and recalculates affected lifts once after commit.
- **Presence:** `recordPresence` validates a random visitor key, hashes it with a daily rotating HMAC, and upserts one row per daily hash. Riding reports may include derived chair motion (`moving` or `stopped`), source, and duration. `liftStatus.js` may turn that into a short automatic hold or closure. When a rider leaves a chair (`skiing` after unload, moving to another lift, or starting a new loaded ride), the server stores the ride duration in `lift_ride_observations` with no visitor key or hash. `liftStatus.js` also opens a lift that an operator marked non-open when two recent rides are confirmed within 30 minutes, counting completed rides, riders on the chair now, and passive queue-load observations without double-counting one ride; ride evidence only counts after the last operator status change. `buildBoard` returns `ride_time` with the official published time and the median of recent app rides.
- **Routing:** `recommendRoutes` scores open lifts by the chosen goal (including terrain goals for green, blue, black, double black, and terrain park), spreads multiple riders with capacity-weighted assignment, and limits from-lift suggestions to reachable lifts. If the best goal lift is not directly reachable, it finds an open bridge lift and marks the final goal. `preview: true` returns the same recommendation without writing rider counts.
- **Snow:** `snow.js` refreshes resort snow from Open-Meteo, falls back to the National Weather Service and NRCS SNOTEL, and writes daily history.
- **Runs scraper:** `runs.js` reads a resort trail report page. For Summit at Snoqualmie it finds the report code in the Mountain Report page, reads the site's public ReportPal trail report, and stores every trail, non-designated trail, terrain park, and pipe with all published fields. The server refreshes all configured mountains on start and every 15 minutes; `POST /api/v1/admin/resorts/:id/runs/sync` runs it on demand. Staff can add, edit, and delete runs by hand on the mountain admin page, and staff-added runs stay through website syncs. The same report sets each matched lift's declared open or closed status when it changes and saves each lift's daily opening and closing times, which `buildBoard` returns as `schedule` and lift cards show as closing times. The board returns the saved report, so phones make no extra requests and use no extra battery.

### Database

`backend/server/lib/db.js` wraps `node:sqlite` locally (loaded only when a local file is opened, so the module can run on Workers) and `@libsql/client` when Turso environment variables exist. Migrations run in filename order from `backend/server/migrations/`. The schema holds resorts, lifts, snow conditions, wait observations, wait states, route recommendations, presence, prediction snapshots, app-use days, audit rows, contact messages, staff users, `api_clients` (migration `010_api_access.sql`), queue lines (migration `011_dual_queue_lines.sql`), scraped and staff-added resort runs plus runs source settings (migrations `012_resort_runs.sql` and `016_manual_runs.sql`), swapped saved queue sides for the downhill view (migration `013_queue_side_downhill_view.sql`), and measured lift ride durations plus corrected lift facts (migration `015_lift_facts_and_ride_times.sql`).

### Backup API on Cloudflare Workers

`backend/worker/index.js` is a second entry point for the same Express app. It imports `httpServerHandler` from `cloudflare:node`, creates a fresh `@libsql/client/web` client for each request and each scheduled invocation (a client cached across requests breaks Cloudflare's request-context promise rules), exposes it through `AsyncLocalStorage`, calls `createApp({ db, serveStatic: false, compressJson: false, backgroundSnowRefresh: false, inlineWaitRecalculation: false, observationBatchLimit: 4 })`, listens on the internal port 3000, and exports `httpServerHandler({ port: 3000 })` plus a `scheduled` handler. `wrangler.toml` sets the Worker name `vrtiq-api`, compatibility date `2026-12-26` (Node.js compatibility and HTTP server modules by default), `workers_dev = true`, non-secret vars, and Cron Triggers `* * * * *` and `*/5 * * * *`; the deploy workflow sets the same two triggers through the Cloudflare API. Workers Free allows 50 outbound subrequests per invocation, so the Worker does not run request-time snow refreshes or inline wait-state recalculation, and accepts observation batches of at most 4. The every-minute trigger updates operating state and wait state for two lifts, rotating so each lift refreshes about every 11 minutes. The every-5-minute trigger fetches snow for one resort, rotating through all active resorts, and writes its rows in one batched Turso request. A separate GitHub Actions workflow (`.github/workflows/backup-cron.yml`, scheduled and manually dispatchable) runs `scripts/backup-cron.mjs` against Turso directly for migrations, full snow history, resort run sync, and a full wait-state recalculation; GitHub's scheduled runs can start late, so the Worker Cron Triggers keep live data fresh. `JWT_SECRET`, `RESEND_API_KEY`, `TURSO_DATABASE_URL`, and `TURSO_AUTH_TOKEN` are Worker secrets. `.github/workflows/cloudflare-backup.yml` runs the tests, deploys with `npx wrangler deploy`, sets the Cron Triggers, and pushes those secrets from GitHub Actions secrets. Render and the Worker share the same JWT secret, so an app session or staff token issued by one host works on the other. The Worker itself does not run migrations; the GitHub Actions refresh job applies pending migrations while Render is suspended, and Render can still run them normally later.

`src/api/client.js`, `landing/app.js`, and `landing/contact.js` hold the primary and backup bases. Each request tries the primary first. A network error, timeout, or 5xx reply marks the primary unavailable and retries the request on the backup; the backup stays first for two minutes, then the primary is checked again. HTTP 4xx replies (validation errors, expired app tokens) do not fail over. The web app reads `VITE_API_BASE_URL` and `VITE_API_BACKUP_URL`; the static landing page and contact page read `<meta name="vrtiq-api-base">` and `<meta name="vrtiq-api-backup">`. The Worker has no static assets, so `vrtiq.com` on GitHub Pages remains the front end and does not use Render bandwidth.

## Native shells

`android/` and `ios/` wrap the built web app with Capacitor. Plugins provide background geolocation and barometer access. The browser app cannot run location while closed, so background timing is a native-only feature. `npm run build:native` builds the app with the Render API URL; `npx cap sync` copies it into the shells.

## Launch marketing

Social posting is manual and is not part of the app. The 30-day pre-launch plan, daily post drafts, account setup, and custom email steps are in [`marketing/LAUNCH_PLAYBOOK.md`](../marketing/LAUNCH_PLAYBOOK.md).

## Tests

- Unit tests cover pure logic: routing, reachability, forecast, snow, geofence, motion, privacy, map geometry, and formatting helpers.
- API tests start the Express app against a temporary database and check auth, roles, ingest, board, analytics, contact, CORS, and RFID behavior.
- Playwright tests start a local server with a fresh database. They cover the public board, mobile layout, theme, install prompt, voice controls, admin pages (including API keys and private docs), landing live cards and removed sections, `/app/` routing, blog, local guides, retired docs, SEO files, and the 404 page.

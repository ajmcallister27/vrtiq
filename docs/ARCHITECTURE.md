# Architecture

vrtIQ has three deployable parts. They share one API contract and one visual brand.

```text
GitHub Pages (https://vrtiq.com)
  /                 landing/index.html   static landing page
  /blog/, /docs/    generated from content/*.md
  /app/             React app built with base /app/

Render (https://vrtiq.onrender.com)
  /                 React app built with base /, served from backend/dist/
  /api/v1/*         Express API
  /health/*         health checks

Native shells (Capacitor)
  android/, ios/    load the built web app from the device, call Render API
```

## Landing site and content

`landing/` is plain HTML, CSS, and a few small scripts. There is no framework and no root service worker. `landing/registerSW.js` removes an old worker left by earlier versions and preserves the app worker and voice cache under `/app/`.

`scripts/build-content.mjs` reads Markdown from `content/` and writes static HTML. It also updates the blog teaser between `<!-- journal:start -->` and `<!-- journal:end -->` in `landing/index.html`. Never edit generated pages under `landing/blog/`, `landing/docs/`, `landing/404.html`, `landing/sitemap.xml`, `landing/robots.txt`, `landing/feed.xml`, `landing/llms.txt`, `landing/llms-full.txt`, or `landing/openapi.json` by hand. Edit `content/` or the generator and run `npm run build:content`.

`scripts/build-landing.mjs` first runs the content build, then builds the React app with `VITE_APP_BASE=/app/`, copies it to `landing/app/`, and writes route copies such as `landing/app/lifts/index.html`. Each route copy has its own title, description, robots rule, and canonical URL. The build uses `VITE_API_BASE_URL=https://vrtiq.onrender.com/api/v1` by default.

## Web app

`src/main.jsx` is the entry point:

1. `installPreviewStorage()` replaces `localStorage` with an in-memory store when the page is `/app/?preview=1`. The landing device lab uses this so demo changes never touch real settings.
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

### Voice

`src/lib/neuralVoice.js` talks to `src/lib/kokoroWorker.js`, which runs Kokoro-82M through ONNX Runtime WASM. Model files live under `public/voice/`. The worker chunk is excluded from the PWA precache and cached on first use. The main app still works if voices are unavailable, because device speech is the fallback.

## API

`backend/server/app.js` builds the Express app:

1. Helmet headers with cross-origin resource sharing allowed for the public app.
2. CORS restricted to `vrtiq.com`, its subdomains, the Render host, Capacitor origins, and local development origins.
3. JSON body parsing with a 2 MB limit.
4. Gzip for JSON responses of 1 KB or more.
5. Health checks at `/health`, `/health/live`, and `/health/ready`.
6. Attach-user middleware, then routers: `/api/v1/auth`, `/api/v1/admin`, `/api/v1`.
7. Unknown API routes return JSON 404.
8. Built static files are served when `serveStatic` is on, with an `index.html` fallback for client routes.
9. One error handler turns thrown errors into JSON with an HTTP status and hides internal errors in production.

### Public API flow

- **Board:** `buildBoard` loads resort rows, then fetches lifts, snow, and wait states in parallel per resort. Resorts are built in parallel while caller order is preserved. Each lift card includes operating state, current wait, forecast arrival wait, confidence, and snow details.
- **Observations:** `zeroPiiIngestMiddleware` strips unknown and personal fields, then `processObservationBatch` validates each item, writes an anonymized audit row, inserts valid queue observations, and recalculates affected lifts once after commit.
- **Presence:** `recordPresence` validates a random visitor key, hashes it with a daily rotating HMAC, and upserts one row per daily hash. Riding reports may include derived chair motion (`moving` or `stopped`), source, and duration. `liftStatus.js` may turn that into a short automatic hold or closure.
- **Routing:** `recommendRoutes` scores open lifts by the chosen goal, spreads multiple riders with capacity-weighted assignment, and limits from-lift suggestions to reachable lifts. If the best goal lift is not directly reachable, it finds an open bridge lift and marks the final goal. `preview: true` returns the same recommendation without writing rider counts.
- **Snow:** `snow.js` refreshes resort snow from Open-Meteo, falls back to the National Weather Service and NRCS SNOTEL, and writes daily history.

### Database

`backend/server/lib/db.js` wraps `node:sqlite` locally and `@libsql/client` when Turso environment variables exist. Migrations run in filename order from `backend/server/migrations/`. The schema holds resorts, lifts, snow conditions, wait observations, wait states, route recommendations, presence, prediction snapshots, app-use days, audit rows, contact messages, and staff users.

## Native shells

`android/` and `ios/` wrap the built web app with Capacitor. Plugins provide background geolocation and barometer access. The browser app cannot run location while closed, so background timing is a native-only feature. `npm run build:native` builds the app with the Render API URL; `npx cap sync` copies it into the shells.

## Tests

- Unit tests cover pure logic: routing, reachability, forecast, snow, geofence, motion, privacy, map geometry, and formatting helpers.
- API tests start the Express app against a temporary database and check auth, roles, ingest, board, analytics, contact, CORS, and RFID behavior.
- Playwright tests start a local server with a fresh database. They cover the public board, mobile layout, theme, install prompt, voice controls, admin pages, landing live cards, the device lab, `/app/` routing, blog, docs, SEO files, and the 404 page.

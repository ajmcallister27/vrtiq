# vrtIQ

vrtIQ is a free, pass-agnostic lift-wait app for skiers and snowboarders. It shows live lift wait times, adds live snow data to every lift prediction, and helps riders pick the best lift. Riders never need an account and never type a wait time.

## What is included

- **At-a-glance home** at `/` and **Lift times & controls** at `/lifts`. The app (and installed PWA) opens straight to At a glance: one big best lift, large lift cards for the resort the rider is at (all lifts at that resort, open lifts first and closed lifts compact at the bottom), or pinned-lift cards when the rider is not at a resort, the clock, one large alerts on/off button, and one large link to Lift times. Tap the best-lift card anywhere to open a large mode picker for the routing goal, and keep the current lift on screen while picks and board data refresh in the background. At a glance keeps no small controls so it is easy to read and tap with gloves; turning alerts on plays one test line, "This is what alerts will sound like." Lift times is split into three tabs: **Lifts** (best lift with goals, pinned lifts at the top when the rider is at a resort, pinned-lift alerts, collapsible resort sections with open resorts and lifts first and closed lifts compact at the bottom, lift cards with closing times from the resort report, flat-exit notes, wait badges, inline lift details and provenance, and runs served folded under **Runs served**), **Resorts** (multi-resort comparison, favorite resorts, resort chips and search, and each resort folded with its snow report and runs and trails panel), and **Settings** (voice cues and voice settings in one card, next-lift notifications, location and background timing, and install), plus offline caching. Voice cues, alerts, and notifications name the run to take to the next lift, picked from runs the two lifts share and matched to the rider's green, blue, black, double-black, or terrain-park goal. When every lift at a resort is closed or on hold, the board shows "No open lifts" instead of an average wait. Light and dark mode switch in the top bar and persist on the device. A footer on public pages has links (At a glance, Lift times, Contact, Privacy Policy, Admin) and the in-app privacy policy; there is no Glance view link. The contact form is on its own page at `/contact`. The default voice is **Heart**, one of two built-in Kokoro neural voices (**Heart** and **Michael**) that run fully on the device (ONNX Runtime + WASM, ~89 MB bundled quantized model). The selected voice loads after the first screen settles on Wi-Fi, and skips the automatic download on battery saver, data saver, slow or cellular connections, hidden pages, and the landing page demo. A tap on **Start voice cues** or **Test voice** still loads it. The start cue and the current next-lift cue are made in advance, and ready clips stay cached on the device, so the voice controls play at once when used. They are free, unlimited, private, and work offline after the first load; device voices stay available as a fallback and as a user choice. Voice cues and notifications are off until started, and they only suggest lifts reachable from the lift just ridden.
- **Landing page** at `https://vrtiq.com`, served from `landing/`. It uses lift-line photos, real app screenshots, live wait/snow cards from the vrtIQ API (through a short-lived first-party app session), and links to the app at `https://vrtiq.com/app/`. The old voice tester and phone simulator are removed: visitors open the real app at `https://vrtiq.com/app/` instead. A contact form at `https://vrtiq.com/contact.html` saves each message for the super admin dashboard and forwards it by email when `RESEND_API_KEY` is set. A privacy policy for store listings is at `https://vrtiq.com/privacy.html`.
- **Live snow data from an API** for each resort. The server uses Open-Meteo (no key) first and falls back to the National Weather Service plus the nearest NRCS SNOTEL station for base depth when Open-Meteo is rate limited. It refreshes snow on start, every 30 minutes, and in the background on board and admin requests. Open-Meteo also gives up to 14 past days of daily snow, saved as snow history. Each lift prediction shows the snow effect only when real rider wait reports at that mountain measure it: the forecast with snow, the forecast without snow, and the difference in minutes. With no real reports yet, the snow effect is 0 and the card says it is not measured yet. Fixed snow multipliers and capacity-based crowd estimates are not used.
- **Passive geofencing engine** with a resort perimeter and three lift zones: queue entry, chair load, and top unload. It filters walk-away false positives, rejects waits under 15 seconds or over 7,200 seconds, confirms uphill movement, and queues observations offline.
- **Predictive forecast engine** with a 15-minute staleness cutoff, time-decayed live median, 60/40 blending, historical curves, snow and powder demand, closure-overflow propagation, downhill arrival surge, and optional RFID throughput.
- **Lift motion from rider phones.** While a rider is on a chair, the app uses the phone barometer (or GPS elevation when no barometer is available) to tell if the chair is moving or stopped. The phone sends only `moving` or `stopped`, the source, and how long it has lasted; raw pressure and altitude readings stay on the phone. The backend combines fresh reports with the operator status: a moving chair shows the lift as open, a chair stopped for 45 seconds or more puts an open lift on hold, and a stop of 10 minutes or more closes it. An automatic status goes back to the operator status 15 minutes after the last phone report. A lift that an operator marks closed also shows open when two recent rides are recorded on it (completed rides, riders on the chair now, or queue-load reports after the last operator status change); this rider confirmation expires 30 minutes after the rides stop. The 15-minute resort report check also sets each lift open or closed and saves its daily opening and closing times from the resort page.
- **Anti-herding router** with `most_vert`, `green_runs`, `blue_runs`, `black_runs`, `double_black_runs`, `terrain_park`, `shortest_lines`, and `balanced` goals. It tracks active routed riders in a rolling 10-minute window and uses capacity-weighted assignment for concurrent riders. Next-lift alerts name the run to take from the lift just ridden to the recommended next lift, matched to the rider's terrain goal.
- **Admin area** starts at `/admin`, linked only at the bottom of the public page. It requires an admin or resort-operator account. It is split into pages: `/admin` (Mountains & lifts), `/admin/analytics` (App use, predictions, historical wait times by lift with a date and time range graph, live riders, and flagged outliers), `/admin/contact` (Contact messages, super admin only), and `/admin/accounts` (Admin accounts and API access, super admin only), and `/admin/docs` (Internal docs and OpenAPI, super admin only). On **Mountains & lifts**, admins manage snow and a snow graph that shows measured average waits by day of week and snow condition from real rider wait reports (no estimates), refresh snow, rotate the RFID key, and view a zero-PII telemetry audit. On **Analytics**, staff see app-use counts (people using the app now, today, and over 7 days), prediction volume and accuracy by lift, a wait history graph for each lift with a picked date range and local time range (measured waits, hourly averages, forecasts, and summary tiles), a click-to-open view of each lift that shows the app users riding or waiting on it now and how long each waited, live chair motion (Moving or Stopped) and automatic status from phone motion, and flagged large-wait outliers. Super admins can create other admin accounts with different access levels (manager, operator, viewer) and reset passwords on **Admin accounts**; each level is limited to its allowed mountain and actions. Each lift form has checkboxes for every other lift at the same resort that is accessible after riding that lift, plus a search-by-resort-then-lift picker for connections to lifts at other resorts. Only the selected other-resort lifts are listed, which keeps the form compact. These choices control which lifts voice cues and notifications may suggest. If a lift at the resort that fits the rider's goal (including the shortest line) is not directly accessible, routing sends the rider through one open accessible lift that can reach it. The on-screen alert, voice cue, and notification say to take that lift first and name the destination as the final goal. The lift forms also manage lift details, status, and map zones for the mountain area and lift geofences. A super admin types a mountain name and place (or coordinates): the server finds the location, elevation, timezone, draws the map area, adds a first lift, and builds starter wait curves, and returns right away while live snow loads in the background. Any admin can add a lift with just a name: the server picks the lift type, capacity, ride time, and map zones inside the mountain area, and builds starter wait curves. Admins can edit any mountain or lift on the map: drag the map to move it with the pointer, zoom with the mouse wheel or a two-finger pinch, drag a point to move it, tap + on a line to add a point, remove selected points, or type a center latitude and longitude to make a standard-size box around that point (2.2 km × 2.2 km for the mountain area, and set sizes of 70 m × 55 m, 55 m × 50 m, and 150 m × 130 m for the queue line, chair load, and top unload zones). Admins can also add runs by hand and edit or delete any run. Staff-added runs stay when the website runs sync, and each run can be linked to the lifts that serve it. Super admins can delete a mountain; any admin can delete a lift. Each delete asks for confirmation first. No demo analytics data is seeded: app use, wait reports, predictions, accuracy checks, and outliers come only from real app use. Prediction counts cover open lifts only: the server records a wait prediction snapshot only while a lift is open, and stops when a lift is closed or on hold.
- **Installable PWA** with an install prompt in the top bar and on Lift times, a service worker, cached board snapshots, and an offline voice cache. The installed app opens to At a glance, not the landing page. The app shell is split into lazy routes, fonts are self-hosted, and the service worker precaches only the public shell and fonts; the voice worker and admin bundle load on demand.
- **Background location prompt** in the app and native shells: first-run and location settings ask for location and explain "Allow all the time" (iPhone: "Always Allow") so lift timing can run while the app is closed. Browsers and PWAs only provide location while the page is open, and the app says so.
- **Blog, local guides, and private docs.** The blog (`Field notes`) at `https://vrtiq.com/blog/` and two local guides for Alpental and Summit at Snoqualmie-West (`/alpental-lift-wait-times.html`, `/summit-at-snoqualmie-lift-wait-times.html`) are generated from Markdown in `content/` and the guide table in `scripts/build-content.mjs` into static, JavaScript-free pages with clean URLs. The blog is linked only from the landing page and the footer. The build also writes `sitemap.xml`, `robots.txt`, `feed.xml`, a real noindex `404.html`, and the private docs bundle at `backend/private/docs.json`. Public `/docs/`, `/openapi.json`, `/llms.txt`, and `/llms-full.txt` are removed and return a noindex 404. Super admins read the internal guide and OpenAPI spec at `/admin/docs`, or `GET /api/v1/admin/docs`. Every public page has a unique title, description, canonical URL, Open Graph and Twitter tags, breadcrumb navigation, and JSON-LD structured data. App routes update their own metadata through `src/lib/seo.js`, and static route copies for `/app/lifts`, `/app/privacy`, `/app/contact`, `/app/admin/*`, and `/app/login` carry their own robots and canonical tags. Maintainer guides are in `docs/`.
- **Locked API for future monetization.** Data and ingest routes require a first-party app session token (`X-Vrtiq-App-Token`), a revocable API key (`X-API-Key`) issued by a super admin, or a staff bearer token. The rider app and landing page get a 30-minute app token from `POST /api/v1/app/session` using an allowed Origin and send it automatically. Approved clients get a key from `/admin/accounts`, stored only as a hash, with a plan, `read` or `ingest` scope, per-minute limit, optional expiry, and revoke. Only the contact form and RFID throughput route stay outside this gate. The browser token is not a paywall; hard per-user access control needs rider accounts or a paywall later. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#api-access-control).
- **Automated tests** with Vitest unit and API suites and Playwright browser tests.

## Stack

- React 18, Vite, Tailwind CSS, React Router, Recharts, and Lucide icons.
- Node.js 24 with Express and the built-in `node:sqlite` driver in `backend/`.
- SQLite database with SQL migrations and an idempotent seed.
- PWA manifest and service worker from `vite-plugin-pwa`.
- Capacitor 8 shells in `android/` and `ios/` use `@capacitor-community/background-geolocation` for native background checkpoints and `@capgo/capacitor-barometer` for phone barometer readings while riding.

Snow data comes from the free Open-Meteo forecast API (with NWS and NRCS SNOTEL fallback). The admin map editor uses free OpenStreetMap tiles. The voice cue uses the open Kokoro-82M quantized model (voices `af_heart` and `am_michael`) and ONNX Runtime WASM bundled under `public/voice/`; it needs no API key and makes no network calls after the assets are cached. See `STORE_GUIDE.md` for deployment and store release steps.

## Run locally

```bash
npm install
npm run db:reset
npm run dev
```

The Vite app runs on `http://localhost:5173` and proxies `/api` to the API on port 3000. Start the API separately if it is not already running:

```bash
npm start
```

Production build and server:

```bash
npm run build
npm start
```

The Express server serves `dist/` and falls back to `index.html` for client routes.

## Seed accounts

The public board has no login. The admin area uses seeded accounts.

| Role | E-mail | Password |
| --- | --- | --- |
| Super admin | `admin@vrtiq.app` | `vrtiq-demo-2026` |
| Alpental operator | `operator@alpental.com` | `alpental-demo-2026` |
| Snoqualmie-West operator | `operator@summitwest.com` | `summitwest-demo-2026` |

Seed operators have the **manager** access level for their assigned mountain. Super admins can create managers, operators, and viewers from the **Admin accounts** page. Also seeded: Summit at Snoqualmie-Central and an open connection from Wildside to Triple 60, which admins can change from the Wildside lift form.

Change all seeded passwords and `JWT_SECRET` before a public deployment.

## Environment

Copy `.env.example` to `.env` for local use.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | API and production web server port |
| `DATABASE_PATH` | `./data/vrtiq.db` | Local SQLite fallback when Turso is not set |
| `TURSO_DATABASE_URL` | empty | Production libSQL database URL |
| `TURSO_AUTH_TOKEN` | empty | Production libSQL auth token |
| `JWT_SECRET` | development fallback | Signs admin tokens |
| `CORS_ALLOWED_ORIGINS` | empty | Comma-separated allowed browser origins. `vrtiq.com`, `*.vrtiq.com`, local development origins, and Capacitor origins are always allowed. |
| `AUTO_SEED` | `true` | Migrate and seed on server start |
| `SNOW_API_DISABLED` | `false` | Set to `true` to skip automatic snow API refreshes |
| `NWS_USER_AGENT` | `vrtIQ/2.0 (https://vrtiq.com; ajmcallister27@gmail.com)` | Contact header sent to the National Weather Service fallback API |
| `RESEND_API_KEY` | empty | Server-only Resend key that forwards contact form messages by email. Empty keeps messages in the admin dashboard only. |
| `CONTACT_EMAIL_TO` | `ajmcallister27@gmail.com` | Inbox that receives forwarded contact form messages |
| `CONTACT_EMAIL_FROM` | `vrtIQ Contact <onboarding@resend.dev>` | Sender for forwarded contact form messages. Use an address on a verified Resend domain for production sending. |
| `VRTIQ_APP_TOKEN_TTL_SECONDS` | `1800` | Lifetime of first-party app session tokens, in seconds |
| `APP_SESSION_ALLOWED_ORIGINS` | empty | Extra comma-separated origins that may request app sessions, such as a preview host |
| `VITE_APP_BASE` | `/` | Vite public base. `npm run build:landing` sets `/app/` so the app works at `https://vrtiq.com/app/`. |
| `VITE_API_BASE_URL` | `/api/v1` | Frontend API base. Use `/api/v1` when the app is served by the same Express server; `npm run build:landing` and `npm run build:native` set `https://vrtiq.onrender.com/api/v1`. |
| `VITE_API_BACKUP_URL` | Worker backup when the API base is an absolute URL | Second frontend API base. Clients try it when the primary API fails or returns a 5xx error. `npm run build:landing` and `npm run build:native` set `https://vrtiq-api.vrtiq-backup.workers.dev/api/v1`. |

## Tests

```bash
npm test
npx playwright install chromium
npm run test:e2e
```

`npm test` runs the unit and API suites. `npm run test:e2e` builds the app and the `/app/` bundle, starts a fresh test server on port 3100 with `data/e2e.db`, and runs the browser tests. The browser suite covers the landing page and `/app/` service worker (with a local static server), the simple at-a-glance home, Lift times controls and install, theme switch, the real offline Kokoro voice plus device fallback, admin access levels and next-lift connections, admin map editing, the public board, the blog and local guide pages, retired private docs, SEO files, API key management, and the 404 page.

## Docs, blog, and code guide

```bash
npm run build:content   # Markdown -> blog, local guides, private docs, sitemap, robots, RSS, 404, landing teaser
```

Edit `content/docs.md` or add a Markdown file in `content/blog/`, then run `npm run build:content`. Local guide text lives in `scripts/build-content.mjs`. `npm run build:landing` runs the content build automatically before building the app. Do not edit generated files under `landing/blog/`, `landing/alpental-lift-wait-times.html`, `landing/summit-at-snoqualmie-lift-wait-times.html`, `backend/private/docs.json`, `landing/404.html`, `landing/sitemap.xml`, `landing/robots.txt`, or `landing/feed.xml` by hand.

See [`docs/README.md`](docs/README.md) for the repository and code map, [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how the app, API, and native shells fit together, and [`docs/CONTENT.md`](docs/CONTENT.md) for the content and SEO workflow.

## Launch plan and marketing

Social posting is manual and is not part of the app. Read [`marketing/LAUNCH_PLAYBOOK.md`](marketing/LAUNCH_PLAYBOOK.md) for the 30-day pre-launch plan (December 19 to January 17), daily post drafts for Facebook, X, and Instagram, account setup, and how to set up `hello@vrtiq.com` for the contact form. Partner pitch templates are in [`marketing/OUTREACH.md`](marketing/OUTREACH.md), and app store listing copy is in [`marketing/ASO.md`](marketing/ASO.md).

## API overview

All `/api/v1` responses carry `X-Robots-Tag: noindex, nofollow`. Full details and the OpenAPI spec are served only to a signed-in super admin at `/admin/docs` and `GET /api/v1/admin/docs`.

Open routes:

- `POST /api/v1/app/session` returns a 30-minute app token (`X-Vrtiq-App-Token`). Allowed only for first-party Origins: same-origin requests, `*.vrtiq.com`, `vrtiq.onrender.com`, `vrtiq-api.vrtiq-backup.workers.dev`, Capacitor local origins, and localhost / 127.0.0.1 development ports. Rate limited.
- `POST /api/v1/contact` (`{ name, email, message }` saves a contact form message, rate limited, and forwards it by email when configured)
- `POST /api/v1/integrations/rfid-throughput` (per-resort RFID key)
- `/health`, `/health/live`, `/health/ready`

Locked data and ingest routes. Send `X-Vrtiq-App-Token` from the first-party app, or `X-API-Key` from an approved client with the matching scope, or a staff `Authorization: Bearer` token:

- `GET /api/v1/resorts` (`read`)
- `GET /api/v1/board?resorts=alpental,snoqualmie-west` (`read`)
- `GET /api/v1/widget/summary` (`read`; powers the live cards on the landing page)
- `GET /api/v1/tracking/zones` (`read`)
- `POST /api/v1/routing/recommend` (`read`)
- `POST /api/v1/observations/batch` (`ingest`)
- `POST /api/v1/app/presence` (`ingest`; anonymous presence heartbeat for app-use counts and current lift riders; while riding it also accepts `motion_state`, `motion_source`, and `motion_seconds`)

Locked requests with no token, an invalid or expired token, or a revoked key get `401` with a JSON error. A key without the needed scope gets `403`. Rate limits return `429` with `Retry-After`.

Staff routes:

- `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- `/api/v1/admin/*` for resort, lift, curve, RFID, user, API key, and telemetry management
- `GET /api/v1/admin/docs` for the internal docs Markdown, rendered HTML, and OpenAPI spec (super admin only)
- `GET /api/v1/admin/api-keys`, `POST /api/v1/admin/api-keys`, `DELETE /api/v1/admin/api-keys/:id` to list, create, and revoke API clients (super admin only; the raw key is returned once on create)
- `POST /api/v1/admin/resorts/quick-add` to add a mountain from a name and place or coordinates (super admin); live snow loads in the background after the reply
- `PUT /api/v1/admin/resorts/:id` and `DELETE /api/v1/admin/resorts/:id` to edit a mountain and its map area or delete it (delete is super admin only)
- `POST /api/v1/admin/resorts/:id/lifts/quick-add` to add a lift from a name with automatic type, capacity, zones, curves, and optional `accessible_lift_ids`
- `PUT /api/v1/admin/lifts/:id` and `DELETE /api/v1/admin/lifts/:id` to edit lift details, map zones, or `accessible_lift_ids`, and delete a lift
- `GET /api/v1/admin/insights/snow` for measured average waits by weekday and snow condition (real rider wait reports only)
- `GET /api/v1/admin/analytics` for app use, prediction volume, accuracy by lift, and flagged outliers
- `GET /api/v1/admin/lifts/:id/activity` for the app users on one lift now and their wait times
- `POST /api/v1/admin/snow/refresh` to pull fresh snow data from the weather API
- `GET /api/v1/admin/contact-messages` and `POST /api/v1/admin/contact-messages/:id/read` for contact form messages (super admin only)

Observation payloads are sanitized at the ingest boundary. Only lift-level fields are stored: `lift_id`, `observed_at_utc`, `wait_seconds`, `source`, and `is_offline_backfill`. User IDs, device IDs, IP addresses, raw coordinates, and GPS trails are stripped and never persisted. Presence heartbeats send a random app key; the server stores only a daily rotating HMAC hash plus resort, lift, and riding state, and never the raw key. While riding, the phone also sends the derived chair motion (`moving` or `stopped`), its source (`barometer` or `gps`), and how long it has lasted; raw pressure and altitude values are never sent or stored. Wait predictions are saved as snapshots so later wait reports can be checked against them for accuracy.

## Native shells

The `android/` and `ios/` projects are Capacitor 8 shells. They include the background-geolocation plugin, the barometer plugin, Android location and foreground-service permissions, and iOS location and motion usage descriptions with the `location` background mode. The iOS app includes `PrivacyInfo.xcprivacy` with required-reason API declarations, no tracking, and two collected data types that match the App Privacy answers: Other Usage Data and Device ID (both not linked and not used for tracking, for App Functionality and Analytics). Android backup and device transfer are disabled with `data_extraction_rules.xml` so staff sessions and queued reports stay on the phone. Icons and splash screens use the vrtIQ mountain logo. Store-ready screenshots, a feature graphic, and app icons live in `store-assets/`.

```bash
npm run build:native   # builds with VITE_API_BASE_URL=https://vrtiq.onrender.com/api/v1
npx cap sync
npx cap open android   # Android Studio
npx cap open ios       # Xcode (macOS only)
```

Android was compiled earlier in this workspace: `./gradlew assembleDebug` produced a signed debug APK, and `./gradlew bundleRelease` produced an unsigned release AAB. Rebuild after the latest manifest and backup changes. Release signing reads `VRTIQ_ANDROID_KEYSTORE`, `VRTIQ_ANDROID_KEYSTORE_PASSWORD`, `VRTIQ_ANDROID_KEY_ALIAS`, and `VRTIQ_ANDROID_KEY_PASSWORD` from the environment or `~/.gradle/gradle.properties`. The iPhone project was synced and checked, but iOS builds need macOS and Xcode. Native apps were not run on a physical device or emulator here. See `STORE_GUIDE.md` for the full Android and iPhone store walkthrough.

The browser PWA checks location while it is open. Phone browsers do not give web pages access to the barometer, so the browser app uses GPS elevation for chair motion, and mobile browsers pause location updates when the page is hidden. The native shells read the phone barometer and keep lift-area timing running in the background after the user grants location permission. Native tracking is battery-aware: outside a resort it requests coarse, slow fixes (`balanced`, 60 s, 50 m) and pauses when stationary on iOS; near and inside a resort it switches to accurate 10 s / 20 m fixes. The geofence engine keeps its state while the stream swaps accuracy, ignores low-accuracy fixes (over 200 m) for resort changes, waits 30 s of reliable fixes outside the current perimeter before switching resorts or ending a session, and picks the resort and queue lift nearest the rider when areas overlap. `patches/@capacitor-community+background-geolocation+1.3.2.patch` adds these options to the plugin, and `postinstall` reapplies the patch. On first location use in the native app, and in Location settings, the app prompts for background access (`Allow all the time` on Android, `Always Allow` on iPhone) so lift timing can keep running while the app is closed. Browsers and installed PWAs cannot run location while closed, so the web prompt explains that limit. Board refresh, at-a-glance refresh, presence heartbeats, offline sync, and background voice cues also slow or pause when the page is hidden or battery saver is on. Test both platforms on real devices before release.

## Deploy

The production setup uses the existing services:

- **Landing page and app (root domain):** GitHub Pages at `https://vrtiq.com`, deployed by `.github/workflows/gh-pages.yml` on every push to `master`. The workflow runs `npm ci` and `npm run build:landing`, which builds the React app with base `/app/` and API base `https://vrtiq.onrender.com/api/v1`, then copies it to `landing/app/` (ignored in git) with route copies for `/app/lifts`, `/app/contact`, `/app/privacy`, `/app/admin`, `/app/admin/analytics`, `/app/admin/contact`, `/app/admin/accounts`, `/app/admin/docs`, `/app/login`, and `/app/glance` (which opens At a glance). It uploads the `landing/` folder, including the generated blog, two local guides, sitemap, robots, RSS, and a dedicated noindex `404.html`. Private docs and OpenAPI are never copied to `landing/`. Old `/admin`, `/glance`, and `/login` links still redirect to `/app/...`, and old root service worker caches are cleared without touching the `/app/` worker or its offline voice cache.
- **API and Render app:** Render web service `vrtiq`, auto-deployed from `master`. The API source lives in `backend/`, the service root. The Express server serves the built app from `backend/dist/` at `/` and the API at `/api/v1` on the same origin at `https://vrtiq.onrender.com/`. Public content paths (`/blog/`, the two local guide pages, `/robots.txt`, `/sitemap.xml`, `/privacy.html`, and related files) redirect to `https://vrtiq.com`. Retired `/docs`, `/docs/`, `/openapi.json`, `/llms.txt`, and `/llms-full.txt` return a noindex 404 on both hosts. App shells on `vrtiq.onrender.com` send `X-Robots-Tag: noindex` (and `nofollow` on `/admin` and `/login`) so the canonical site stays primary, and `HEAD` requests return the app shell like `GET`. `render.yaml` matches the Render settings: build `npm ci && npm run generate`, start `npm start`. Add `RESEND_API_KEY` in the Render dashboard to turn on contact form email forwarding. After changing `src/`, run `npm run build:render` and commit `backend/dist/` if you want the Render-served app copy refreshed too.
- **Backup API (Cloudflare Workers):** `https://vrtiq-api.vrtiq-backup.workers.dev`, deployed by `.github/workflows/cloudflare-backup.yml` on every push to `master` that changes the API. The Worker runs the same Express app through `cloudflare:node` (`httpServerHandler`) with `serveStatic: false`, so it serves only `/api/v1/*` and `/health/*`. It uses the shared Turso database and the same `JWT_SECRET` as Render, so app sessions and staff tokens work on either host. Workers Free allows 50 outbound subrequests per invocation, so the Worker skips request-time snow refreshes and inline wait-state recalculation, and caps observation batches at 4. Worker Cron Triggers keep live data fresh inside that limit: every minute updates two lifts (each lift refreshes about every 11 minutes), and every 5 minutes refreshes snow for one resort (each resort refreshes about every 20 minutes). `.github/workflows/backup-cron.yml` runs `scripts/backup-cron.mjs` against Turso directly for migrations, full snow history, resort run sync, and a full wait-state recalculation; GitHub scheduled runs can start late, so it is backed up by the Worker Cron Triggers. Worker files are `wrangler.toml` and `backend/worker/index.js`. GitHub Actions secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `JWT_SECRET`, `RESEND_API_KEY`, `TURSO_DATABASE_URL`, and `TURSO_AUTH_TOKEN` keep the Worker deployed and its runtime secrets in sync. The web app, landing page, and contact form try Render first, then this Worker on a network error, timeout, or 5xx reply, and keep using the Worker for two minutes before checking Render again. Native app bundles also include both URLs. Cloudflare's free plan allows 100,000 Worker requests per day; static files stay on GitHub Pages and do not count toward that limit.
- **Database:** the existing Turso database. When both Turso variables are set, the server connects through `@libsql/client`, applies `backend/server/migrations/*.sql` in order, seeds idempotently, and stores all new tables beside the legacy Prisma tables. Without Turso variables, it falls back to the local SQLite file at `DATABASE_PATH`. The Cloudflare backup connects with `@libsql/client/web` and does not run migrations itself; the backup cron applies pending migrations on its first run while Render is suspended, and Render runs them normally when it starts.

Post-deploy checks:

```bash
curl -f https://vrtiq.onrender.com/health/ready
curl -f https://vrtiq-api.vrtiq-backup.workers.dev/health/ready
curl -f https://vrtiq.com/
curl -f https://vrtiq.com/app/
curl -f https://vrtiq.com/app/manifest.webmanifest
curl -f https://vrtiq.com/privacy.html
curl -f https://vrtiq.com/contact.html
curl -f https://vrtiq.com/alpental-lift-wait-times.html
curl -f https://vrtiq.com/summit-at-snoqualmie-lift-wait-times.html
curl -f https://vrtiq.com/blog/
curl -f https://vrtiq.com/sitemap.xml
curl -f https://vrtiq.com/robots.txt
curl -f https://vrtiq.com/feed.xml
# Locked data must say 401 to an anonymous request, and retired docs must say 404.
test "$(curl -s -o /dev/null -w '%{http_code}' https://vrtiq.onrender.com/api/v1/resorts)" = 401
test "$(curl -s -o /dev/null -w '%{http_code}' https://vrtiq-api.vrtiq-backup.workers.dev/api/v1/resorts)" = 401
test "$(curl -s -o /dev/null -w '%{http_code}' https://vrtiq.com/docs/)" = 404
test "$(curl -s -o /dev/null -w '%{http_code}' https://vrtiq.com/openapi.json)" = 404
```

GitHub Pages returns a real `404.html` for unknown paths. It has its own noindex message and still redirects old app paths such as `/admin` to `/app/admin`. Confirm `https://vrtiq.com` shows the landing page with live wait cards, `https://vrtiq.com/app/` shows the app board with snow data, and `https://vrtiq.com/privacy.html` loads. `/health/ready` includes `database.engine` (`libsql` for Turso, `sqlite` for the local fallback) and `database.persistent` so you can confirm the production database target without exposing credentials. Deployment notes, Android signing, and App Store steps are in `STORE_GUIDE.md`. Your personal checklist of remaining steps is in `TODO.md`.

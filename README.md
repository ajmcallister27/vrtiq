# vrtIQ

vrtIQ is a free, pass-agnostic lift-wait app for skiers and snowboarders. It shows live lift wait times, adds live snow data to every lift prediction, and helps riders pick the best lift. Riders never need an account and never type a wait time.

## What is included

- **Public lift board** at `/` with multi-resort comparison, resort chips and search, lift cards, flat-exit notes, wait badges, arrival estimates, provenance, pinned-lift alerts, daily-goal routing, helmet audio with a voice picker and test cues, a glance view at `/glance`, and offline caching. When every lift at a resort is closed or on hold, the board shows "No open lifts" instead of an average wait. The voice picker lists natural, neural, and enhanced voices first so spoken cues sound realistic, remembers the choice, and can test the next-lift and no-open-lift cues.
- **Live snow data from an API** for each resort. The server uses Open-Meteo (no key) first and falls back to the National Weather Service plus the nearest NRCS SNOTEL station for base depth when Open-Meteo is rate limited. It refreshes snow on start, every 30 minutes, and in the background on board and admin requests. Open-Meteo also gives up to 14 past days of daily snow, saved as snow history. Each lift prediction shows the snow effect only when real rider wait reports at that mountain measure it: the forecast with snow, the forecast without snow, and the difference in minutes. With no real reports yet, the snow effect is 0 and the card says it is not measured yet. Fixed snow multipliers and capacity-based crowd estimates are not used.
- **Passive geofencing engine** with a resort perimeter and three lift zones: queue entry, chair load, and top unload. It filters walk-away false positives, rejects waits under 15 seconds or over 7,200 seconds, confirms uphill movement, and queues observations offline.
- **Predictive forecast engine** with a 15-minute staleness cutoff, time-decayed live median, 60/40 blending, historical curves, snow and powder demand, closure-overflow propagation, downhill arrival surge, and optional RFID throughput.
- **Lift motion from rider phones.** While a rider is on a chair, the app uses the phone barometer (or GPS elevation when no barometer is available) to tell if the chair is moving or stopped. The phone sends only `moving` or `stopped`, the source, and how long it has lasted; raw pressure and altitude readings stay on the phone. The backend combines fresh reports with the operator status: a moving chair shows the lift as open, a chair stopped for 45 seconds or more puts an open lift on hold, and a stop of 10 minutes or more closes it. An automatic status goes back to the operator status 15 minutes after the last phone report.
- **Anti-herding router** with `most_vert`, `blue_runs`, `shortest_lines`, and `balanced` goals. It tracks active routed riders in a rolling 10-minute window and uses capacity-weighted assignment for concurrent riders.
- **Admin area** at `/admin`, linked only at the bottom of the public page. It requires an admin or resort-operator account. It includes app-use analytics (people using the app now, today, and over 7 days), prediction volume and accuracy by lift, a click-to-open view of each lift that shows the app users riding or waiting on it now and how long each waited, live chair motion (Moving or Stopped) and automatic status from phone motion, flagged large-wait outliers, a snow graph that shows measured average waits by day of week and snow condition from real rider wait reports (no estimates), a live snow refresh, lift status controls, RFID key rotation, and a zero-PII telemetry audit. It also adds, edits, and deletes mountains and lifts, with a map editor for the mountain area and lift geofences. A super admin types a mountain name and place (or coordinates): the server finds the location, elevation, timezone, draws the map area, adds a first lift, and builds starter wait curves, and returns right away while live snow loads in the background. Any admin can add a lift with just a name: the server picks the lift type, capacity, ride time, and map zones inside the mountain area, and builds starter wait curves. Admins can edit any mountain or lift on the map: drag a point to move it, tap + on a line to add a point, and remove selected points. Super admins can delete a mountain; any admin can delete a lift. Each delete asks for confirmation first. No demo analytics data is seeded: app use, wait reports, predictions, accuracy checks, and outliers come only from real app use. Prediction counts cover open lifts only: the server records a wait prediction snapshot only while a lift is open, and stops when a lift is closed or on hold.
- **PWA** with an installable manifest, offline service worker, and cached board snapshots.
- **Automated tests** with Vitest unit and API suites and Playwright browser tests.

## Stack

- React 18, Vite, Tailwind CSS, React Router, Recharts, and Lucide icons.
- Node.js 24 with Express and the built-in `node:sqlite` driver in `backend/`.
- SQLite database with SQL migrations and an idempotent seed.
- PWA manifest and service worker from `vite-plugin-pwa`.
- Capacitor 8 shells in `android/` and `ios/` use `@capacitor-community/background-geolocation` for native background checkpoints and `@capgo/capacitor-barometer` for phone barometer readings while riding.

No paid third-party service is required. Snow data comes from the free Open-Meteo forecast API. The admin map editor uses free OpenStreetMap tiles and needs no key.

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
| `CORS_ALLOWED_ORIGINS` | empty | Comma-separated allowed browser origins |
| `AUTO_SEED` | `true` | Migrate and seed on server start |
| `SNOW_API_DISABLED` | `false` | Set to `true` to skip automatic snow API refreshes |
| `NWS_USER_AGENT` | `vrtIQ/2.0 (https://vrtiq.com; dev@vrtiq.app)` | Contact header sent to the National Weather Service fallback API |
| `VITE_API_BASE_URL` | `/api/v1` | Frontend API base when the API is on another origin |

## Tests

```bash
npm test
npx playwright install chromium
npm run test:e2e
```

`npm test` runs the unit and API suites. `npm run test:e2e` builds the app, starts a fresh test server on port 3100 with `data/e2e.db`, and runs the browser tests.

## API overview

Public routes:

- `GET /api/v1/resorts`
- `GET /api/v1/board?resorts=alpental,snoqualmie-west`
- `GET /api/v1/widget/summary`
- `GET /api/v1/tracking/zones`
- `POST /api/v1/observations/batch`
- `POST /api/v1/app/presence` (anonymous presence heartbeat for app-use counts and current lift riders; while riding it also accepts `motion_state`, `motion_source`, and `motion_seconds`)
- `POST /api/v1/routing/recommend`
- `POST /api/v1/integrations/rfid-throughput`

Authenticated routes:

- `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- `/api/v1/admin/*` for resort, lift, curve, RFID, user, and telemetry management
- `POST /api/v1/admin/resorts/quick-add` to add a mountain from a name and place or coordinates (super admin); live snow loads in the background after the reply
- `PUT /api/v1/admin/resorts/:id` and `DELETE /api/v1/admin/resorts/:id` to edit a mountain and its map area or delete it (delete is super admin only)
- `POST /api/v1/admin/resorts/:id/lifts/quick-add` to add a lift from a name with automatic type, capacity, zones, and curves
- `PUT /api/v1/admin/lifts/:id` and `DELETE /api/v1/admin/lifts/:id` to edit lift details or map zones and delete a lift
- `GET /api/v1/admin/insights/snow` for measured average waits by weekday and snow condition (real rider wait reports only)
- `GET /api/v1/admin/analytics` for app use, prediction volume, accuracy by lift, and flagged outliers
- `GET /api/v1/admin/lifts/:id/activity` for the app users on one lift now and their wait times
- `POST /api/v1/admin/snow/refresh` to pull fresh snow data from the weather API

Observation payloads are sanitized at the ingest boundary. Only lift-level fields are stored: `lift_id`, `observed_at_utc`, `wait_seconds`, `source`, and `is_offline_backfill`. User IDs, device IDs, IP addresses, raw coordinates, and GPS trails are stripped and never persisted. Presence heartbeats send a random app key; the server stores only a daily rotating HMAC hash plus resort, lift, and riding state, and never the raw key. While riding, the phone also sends the derived chair motion (`moving` or `stopped`), its source (`barometer` or `gps`), and how long it has lasted; raw pressure and altitude values are never sent or stored. Wait predictions are saved as snapshots so later wait reports can be checked against them for accuracy.

## Native shells

The `android/` and `ios/` projects are Capacitor 8 shells. They include the background-geolocation plugin, the barometer plugin, Android location and foreground-service permissions, and iOS location and motion usage descriptions with the `location` background mode.

```bash
npm run build
npx cap sync
npx cap open android   # Android Studio
npx cap open ios       # Xcode
```

Native builds were not compiled in this environment. The browser PWA checks location while it is open. Phone browsers do not give web pages access to the barometer, so the browser app uses GPS elevation for chair motion. The native shells read the phone barometer and can keep low-power checkpoint checks on in the background after the user grants location permission. Test both platforms on real devices before release.

## Deploy

The production setup keeps the existing services:

- **Frontend:** GitHub Pages at `https://vrtiq.com`, deployed by `.github/workflows/gh-pages.yml` on every push to `master`. The workflow builds with the `VITE_API_BASE_URL` repository secret (`https://vrtiq.onrender.com/api/v1`).
- **API:** Render web service `vrtiq` at `https://vrtiq.onrender.com`, auto-deployed from `master`. The API source lives in `backend/`, which is the service's root directory. `render.yaml` matches the existing Render settings: build `npm ci && npm run generate` and start `npm start`. Pushes that change `backend/` auto-deploy to Render. The service expects these secrets in the Render dashboard: `JWT_SECRET`, `CORS_ALLOWED_ORIGINS`, `TURSO_DATABASE_URL`, and `TURSO_AUTH_TOKEN`.
- **Database:** the existing Turso database. When both Turso variables are set, the server connects through `@libsql/client`, applies `backend/server/migrations/*.sql` in order, seeds idempotently, and stores all new tables beside the legacy Prisma tables. Without Turso variables, it falls back to the local SQLite file at `DATABASE_PATH`.

Post-deploy checks:

```bash
curl -f https://vrtiq.onrender.com/health/ready
curl -f https://vrtiq.onrender.com/api/v1/resorts
curl -f https://vrtiq.com/manifest.webmanifest
```

Confirm `https://vrtiq.com` loads the board with snow data, the footer admin link opens the admin login, and the snow insight graph loads from the Render API. `/health/ready` includes `database.engine` (`libsql` for Turso, `sqlite` for the local fallback) and `database.persistent` so you can confirm the production database target without exposing credentials.

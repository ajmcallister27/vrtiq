# vrtIQ

vrtIQ is a free, pass-agnostic lift-wait intelligence app for skiers and snowboarders. It uses passive geofence checkpoints, predictive forecasting, and hands-free routing. Riders never need an account and never type a wait time.

## What is included

- **Consumer Lift Time Board** at `/` with Ski/Snowboard mode, multi-resort comparison, resort chips and search, lift cards, snowboard traverse warnings, wait badges, arrival estimates, provenance, pinned-lift alerts, daily-goal routing, helmet audio, a glance view at `/glance`, and offline caching.
- **Passive geofencing engine** with a resort perimeter and three lift zones: queue entry, chair load, and top unload. It filters walk-away false positives, rejects waits under 15 seconds or over 7,200 seconds, confirms uphill movement, and queues observations offline.
- **Predictive forecast engine** with a 15-minute staleness cutoff, time-decayed live median, 60/40 blending, historical curves, snow and powder demand, closure-overflow propagation, downhill arrival surge, and optional RFID throughput.
- **Anti-herding router** with `most_vert`, `blue_runs`, `shortest_lines`, and `balanced` goals. It tracks active routed riders in a rolling 10-minute window and uses capacity-weighted assignment for concurrent riders.
- **Admin and resort creation portal** at `/admin` with role-based access, a guided resort wizard, Leaflet/OpenStreetMap geofence drawing and GeoJSON paste, point-in-polygon testing, lift and curve editors, live status and snow controls, ski-school QR seed campaigns, sponsor campaigns, feed testing, RFID key rotation, and a zero-PII telemetry audit.
- **B2B analytics** at `/b2b` with lift utilization heatmaps, staffing alerts, grooming priority, and a midday lodge surge monitor.
- **Mountain simulator** at `/simulator` with a five-step rider journey, airplane mode, battery slider, 16-minute staleness trigger, and a 100-rider anti-herding stress test.
- **Automated tests** with Vitest unit and API suites and Playwright browser tests.

## Stack

- React 18, Vite, Tailwind CSS, React Router, Leaflet, Recharts, and `qrcode`.
- Node.js 24 with Express and the built-in `node:sqlite` driver in `backend/`.
- SQLite database with SQL migrations and an idempotent seed.
- PWA manifest and service worker from `vite-plugin-pwa`.
- Capacitor 8 shells in `android/` and `ios/` use `@capacitor-community/background-geolocation` for native background checkpoints.

No paid third-party service is required. OpenStreetMap tiles are used by the admin map.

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

Admin and B2B portals use seeded accounts. The consumer app has no login.

| Role | E-mail | Password |
| --- | --- | --- |
| Super admin | `admin@vrtiq.app` | `vrtiq-demo-2026` |
| Alpental operator | `operator@alpental.com` | `alpental-demo-2026` |
| Snoqualmie-West operator | `operator@summitwest.com` | `summitwest-demo-2026` |

Seed ski-school QR tokens:

- `ALP-SCHOOL-26` for Alpental Ski School
- `WEST-SCHOOL-26` for Summit West Snowsports

Open `/?seed_token=ALP-SCHOOL-26` to test QR onboarding. Change all seeded passwords and `JWT_SECRET` before a public deployment.

## Environment

Copy `.env.example` to `.env` for local use.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | API and production web server port |
| `DATABASE_PATH` | `./data/vrtiq.db` | Local SQLite fallback when Turso is not set |
| `TURSO_DATABASE_URL` | empty | Production libSQL database URL |
| `TURSO_AUTH_TOKEN` | empty | Production libSQL auth token |
| `JWT_SECRET` | development fallback | Signs admin and B2B tokens |
| `CORS_ALLOWED_ORIGINS` | empty | Comma-separated allowed browser origins |
| `AUTO_SEED` | `true` | Migrate and seed on server start |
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
- `POST /api/v1/seed-tokens/validate`
- `POST /api/v1/observations/batch`
- `POST /api/v1/routing/recommend`
- `POST /api/v1/sponsors/:id/impression` and `/click`
- `POST /api/v1/integrations/rfid-throughput`
- `POST /api/v1/simulator/staleness`

Authenticated routes:

- `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- `/api/v1/admin/*` for resort, lift, curve, snow, feed, RFID, seed-token, sponsor, user, and telemetry management
- `/api/v1/b2b/*` for resort-scoped crowd-flow analytics

Observation payloads are sanitized at the ingest boundary. Only lift-level fields are stored: `lift_id`, `observed_at_utc`, `wait_seconds`, `source`, and `is_offline_backfill`. User IDs, device IDs, IP addresses, raw coordinates, and GPS trails are stripped and never persisted.

## Native shells

The `android/` and `ios/` projects are Capacitor 8 shells. They include the background-geolocation plugin, Android location and foreground-service permissions, and iOS location usage descriptions with the `location` background mode.

```bash
npm run build
npx cap sync
npx cap open android   # Android Studio
npx cap open ios       # Xcode
```

Native builds were not compiled in this environment. The browser PWA checks location while it is open. The native shells can keep low-power checkpoint checks on in the background after the user grants location permission. Test both platforms on real devices before release.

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

Confirm `https://vrtiq.com` loads the board, admin login works, and B2B analytics load from the Render API. `/health/ready` includes `database.engine` (`libsql` for Turso, `sqlite` for the local fallback) and `database.persistent` so you can confirm the production database target without exposing credentials.

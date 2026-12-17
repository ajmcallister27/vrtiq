# vrtIQ code guide

This folder explains the repository for people who maintain vrtIQ. Core source files start with a short comment, and this guide gives the reading order.

## Read in this order

1. [Architecture](ARCHITECTURE.md): the three deployable parts and how data moves.
2. [Content and SEO](CONTENT.md): how to edit blog posts, local guides, and private docs and what the build generates.
3. This page: where each kind of code lives.

Internal documentation is built from [`content/docs.md`](../content/docs.md) into `backend/private/docs.json`. It is served only to a signed-in super admin at `/admin/docs` and `GET /api/v1/admin/docs`. It is not published on vrtiq.com. Marketing, the social schedule, and the reel studio are documented in [`marketing/README.md`](../marketing/README.md).

## Repository map

### Landing site and public content (`landing/`)

| File or folder | What it does |
| --- | --- |
| `index.html` | Landing page: live board, features, blog teaser, install steps, and links that open the app |
| `styles.css` | Landing page design tokens, sections, and blog teaser styles |
| `content.css` | Reading layouts for blog, local guide, and 404 pages |
| `app.js` | Landing live wait cards (uses a first-party app session token), visibility-aware refresh, and old URL redirects |
| `registerSW.js`, `sw.js` | Clean up the old root service worker without touching `/app/` caches |
| `contact.js` | Contact form submit, timeout, and success/error messages |
| `privacy.html`, `contact.html` | Static policy and contact pages with their own metadata |
| `blog/`, `alpental-lift-wait-times.html`, `summit-at-snoqualmie-lift-wait-times.html` | Generated static pages (do not edit by hand) |
| `404.html` | Generated noindex 404 page with redirects for old app paths |
| `sitemap.xml`, `robots.txt`, `feed.xml` | Generated crawl, indexing, and RSS files |
| `social/` | 14 daily social post JPEGs (1080×1350), built by `npm run social:images` |
| `assets/` | Self-hosted fonts, photos, app screenshots, blog covers, and social card |
| `app/` | Generated React build for `/app/` (ignored in git) |

### Web app (`src/`)

| File or folder | What it does |
| --- | --- |
| `main.jsx` | Entry point: preview storage, theme boot, manual service-worker registration |
| `App.jsx` | Routes, lazy loading, providers, presence heartbeat, preview bridge, error boundary |
| `pages/Home.jsx` | At a glance: best lift, pinned lifts, offline state, large link to Lift times |
| `pages/LiftBoard.jsx` | Lift times: board, goals, controls, route picks, voice/notification controls |
| `pages/Admin.jsx` | Staff sign-in and split admin pages (mountains, analytics, social posts, contact, accounts + API keys, internal docs) |
| `pages/AdminSocial.jsx` | Social posts page: upcoming schedule, image posts, caption and time edits, reel studio, publish and retry controls |
| `lib/preview.js` | In-memory preview storage used by `?preview=1` |
| `pages/Privacy.jsx`, `pages/Contact.jsx` | In-app policy and contact pages |
| `pages/NotFound.jsx` | In-app unknown route message |
| `components/` | Reusable UI: top bar, footer, cards, badges, forms, charts, voice panel, map editor, install prompt |
| `api/client.js` | Fetch wrapper with timeouts, staff auth token, first-party app session cache and retry on 401, reel upload progress, and API method list |
| `lib/DeviceConditions.jsx` | Offline/battery/audio/voice state, queued observation sync, neural voice lifecycle |
| `lib/TrackingContext.jsx` | Location and lift-phase state machine for passive timing |
| `lib/neuralVoice.js`, `lib/kokoroWorker.js` | Main-thread client and worker for the offline Kokoro voice |
| `lib/geofence.js`, `lib/motion.js`, `lib/reachable.js` | Pure logic: lift zones, chair motion, reachable lifts and offline picks |
| `lib/offlineStore.js` | IndexedDB board cache and pending observation queue with localStorage fallback |
| `lib/seo.js` | Per-route title, description, robots, and canonical updates for the SPA |
| `lib/visibleTimer.js`, `lib/deviceState.js`, `lib/preview.js` | Visibility-only timers, device conditions, and landing demo storage |
| `lib/format.js`, `lib/cues.js`, `lib/onboarding.js`, `lib/pins.js`, `lib/presence.js` | Formatting, cue wording, saved preferences, pins, and anonymous presence |
| `lib/AuthContext.jsx`, `lib/ThemeContext.jsx`, `lib/toast.jsx` | Admin session, light/dark theme, and toast state |
| `lib/voice.js`, `lib/notifications.js`, `lib/pwa.js`, `lib/backgroundLocation.js` | Device voices, local notifications, install flow, native background location |
| `lib/locationBridge.js`, `lib/barometerBridge.js`, `lib/mapGeometry.js` | Native plugin bridges and admin map projection |
| `index.css` | Tailwind layers, self-hosted fonts, base controls, safe-area utilities |

### API (`backend/server/`)

| File or folder | What it does |
| --- | --- |
| `index.js` | Start the server, seed/migrate, refresh snow, graceful shutdown |
| `app.js` | Express app: security headers, CORS, JSON gzip, health checks, routes, static app, errors |
| `routes/public.js` | App session, gated board/resorts/widget/zones/presence/observations/routing, RFID, contact, health |
| `routes/auth.js` | Staff login, current user, logout |
| `routes/admin.js` | Staff-only mountain, lift, status, snow, analytics, social schedule and reel studio, contact, connections, account, API key, and private docs routes |
| `routes/social.js` | Due-post queue, publish results, and public unguessable reel media links (noindex, Range support) |
| `lib/apiAccess.js` | First-party Origin check, app token issue/verify, API key and staff gate, rate limiter |
| `lib/apiKeys.js` | Hashed API client keys, plans, scopes, expiry, list/create/revoke |
| `lib/board.js` | Board, resort list, and widget builders; parallel queries per resort |
| `lib/forecast.js` | Wait prediction model, wait states, outlier limits, snow and arrival effects |
| `lib/routing.js` | Goal scoring, anti-herding rider assignment, bridge and final-goal routing |
| `lib/analytics.js` | Presence hashing, app-use counts, prediction accuracy, lift activity |
| `lib/ingest.js`, `lib/privacy.js` | Zero-PII observation sanitizing, audit rows, idempotent batch ingest |
| `lib/liftStatus.js` | Operator and phone-motion lift status rules |
| `lib/connections.js` | Accessible next-lift graph |
| `lib/snow.js`, `lib/snowResponse.js`, `lib/feed.js`, `lib/geo.js` | Snow sources, fallbacks, response bands, feeds, and coordinates |
| `lib/db.js` | SQLite and Turso adapter, transactions, query helpers |
| `lib/auth.js`, `middleware.js` | Password hashing, tokens, role checks, access capabilities |
| `lib/admin.js`, `lib/resortSetup.js`, `lib/contact.js`, `lib/util.js` | Admin helpers, quick-add setup, contact service, shared utilities |
| `lib/socialPosts.js`, `lib/socialDefaults.js` | Social schedule seeding, post edits, due queue, result merging, retries, and serializers |
| `lib/reelPlan.js`, `lib/reelEngine.js`, `lib/reelWorker.js` | Reel planning (pause cuts, caption timing, ASS overlay), ffmpeg renderer, and background editor worker |
| `lib/socialMedia.js` | Chunked storage and range reads for finished reels and covers |
| `seed.js`, `cli.js` | Idempotent seed data and migrate/seed/reset commands |
| `migrations/` | Ordered SQL schema files, including `011_social_posts.sql` for social posts, reels, media chunks, and seed state |
| `assets/fonts/` | Bundled Anton and Poppins fonts (with OFL licenses) for reel captions |
| `private/social-defaults.json` | Generated post templates and reel scripts from `marketing/` |

### Build, tests, and native shells

| Path | What it does |
| --- | --- |
| `scripts/build-content.mjs` | Builds blog, local guides, private docs (Markdown + HTML + OpenAPI), sitemap, robots, RSS, 404, and landing teaser |
| `scripts/build-landing.mjs` | Runs content build, builds app for `/app/`, writes route HTML with route metadata |
| `scripts/social*.mjs` | Due-post Meta publisher, one-time OAuth connect helper, secret uploader, and image renderer |
| `.github/workflows/social-daily.yml` | 15-minute Facebook + Instagram schedule with a manual dry-run input |
| `marketing/` | Strategy, Meta setup, outreach kit, ASO copy, `config.json` post plan, and `reel-scripts.json` |
| `scripts/copy-app-to-render.mjs` | Copies `dist/` to `backend/dist/` for Render |
| `scripts/build-native.mjs` | Builds the web app with the full Render API URL for Capacitor shells |
| `tests/unit/`, `tests/api/` | Vitest unit and API suites |
| `tests/e2e/` | Playwright browser suites for the app, landing page, content pages, and SEO |
| `android/`, `ios/` | Capacitor native shells, permissions, privacy manifest, and backup rules |
| `store-assets/` | Store icons, screenshots, and feature graphic |
| `content/` | Markdown source for private docs and blog posts |
| `docs/` | This maintainer guide |

## Code conventions

- Use short functions with one job and name them for what they do.
- Put a short file header and section comments where a reader would otherwise have to guess.
- Keep pure logic in `src/lib/` or `backend/server/lib/` and test it with Vitest.
- Do not log or store raw location, sensor readings, or personal details.
- Keep the app usable offline and visible-only: timers pause in hidden tabs.
- Keep comments and user-facing copy plain and direct. Use `vrtIQ` with a lowercase `v`.

## Useful checks

```bash
npm run build:content   # rebuild blog, local guides, private docs, sitemap, robots, RSS, 404
npm run social:dry      # preview due social posts without posting
npm test                # unit and API tests
npm run test:e2e        # Playwright, builds app and content first
npm run build           # production app build
npm run build:landing   # content + app for vrtiq.com and /app/
```

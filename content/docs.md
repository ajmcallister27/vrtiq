---
title: vrtIQ documentation
description: Internal guide to the vrtIQ app, wait forecasts, admin tools, and restricted API access for approved clients.
updated: 2026-12-21
---

vrtIQ is a free, pass-agnostic lift-wait app for skiers and snowboarders. It shows live lift waits, predicts the wait when you reach the bottom, adds snow and weather context, and suggests a reachable next lift for the kind of day you want. Riders do not make an account.

This internal guide explains how the app works, where the numbers come from, and how approved clients get API access. It is visible only to signed-in super admins.

## Quick start

### Use it in a browser

Open [vrtiq.com/app](https://vrtiq.com/app/). No install and no sign-up are needed. On first open, choose **Use my location** or **Browse without location**. You can browse the full board without sharing location.

### Install it on your phone

- **iPhone:** open `vrtiq.com/app` in Safari, tap **Share**, then tap **Add to Home Screen**.
- **Android:** open `vrtiq.com/app` in Chrome, then tap **Install** in the app or the browser install prompt.
- **Native apps:** the Android and iPhone shells are built from the same code and add background lift timing and barometer access. Store release steps are covered in the repository's `STORE_GUIDE.md`.

Installed web apps open straight to **At a glance**, not the landing page.

### Open the app

Open the app at [vrtiq.com/app](https://vrtiq.com/app/). It runs in any modern phone or computer browser and can be installed on your phone. The old landing-page voice tester and phone simulator were removed; the app itself has the full board, voice controls, and settings.

## Using the app

### At a glance

At a glance is the simple home screen. It shows:

- The **best lift now**, with the wait predicted for when you reach the bottom. Tap the card anywhere to open a large mode picker and choose what you want most: best overall, most vertical, a terrain type, or the shortest lines. The current lift stays on screen while the new pick loads.
- Your **pinned lifts**, open lifts first and closed or on-hold lifts at the bottom in a compact row.
- The local time and any active offline or battery-saver notice.
- One large **alerts** button. It turns voice cues and notifications on or off together. When you turn alerts on, it plays one test line: "This is what alerts will sound like."
- One large button to **Lift times & controls**.

All small controls live on **Lift times**, so At a glance stays readable with gloves on. Background refreshes keep the text on screen and update it in place when data changes. Saved data shows at once when you return to the page.

### Lift times and controls

Lift times is split into three tabs so the page stays light:

- **Lifts:** the best-lift card with goals, pinned-lift alerts, and each favorite resort's lifts. Each resort section opens and closes. Resorts with open lifts come first. Open lifts come first by wait, and closed or on-hold lifts sit at the bottom in a compact card. A resort with no open lifts folds and moves to the bottom. Open lift cards show status, wait now, forecast arrival wait, official and current ride time, vertical feet, capacity, snow notes, and the confidence of the data. Lift details stay on the card; only the runs a lift serves stay folded under **Runs served** with open runs first. Pin lifts here to show them at a glance and set threshold alerts.
- **Resorts:** your favorite resorts. Pick resorts, compare average waits, open-lift counts, and new snow, and search the full mountain list. Resorts with open lifts come first, and resorts with no open lifts sit at the bottom. Each favorite resort stays folded until you open it, then shows its snow report and its **Runs & trails** panel.
- **Settings:** voice cues and voice settings in one card, next-lift notifications, location and background timing, and install.
- **Voice cues and notifications:** turn on spoken next-lift cues and local notifications, which tell you the next lift and the run to take. The Settings tab controls both, and the large button on At a glance turns both on or off.
- **Location and background timing:** enable location, choose how to time waits, and open phone settings for background access.
- **Install:** install the app or read manual install steps.

### Goals and next-lift routing

Recommendations only include lifts that are open and reachable from where you are.

Voice cues, on-screen alerts, and notifications also name the run to take from the lift you just left to the next lift. The app prefers a run served by both lifts, then a run served by the lift you just left. Open runs come first. With a terrain goal (green, blue, black, double black, or terrain park), the app picks a run with that difficulty when one is available, so the alert matches your preference. Other goals prefer easier open runs.

| Goal | What it looks for |
| --- | --- |
| Balanced | A mix of vertical pace, short wait, capacity, and ride efficiency |
| Most vert | The most vertical feet per minute of wait plus ride time |
| Green runs | Green-rated terrain with the best vertical pace |
| Blue runs | Blue-rated terrain with the best vertical pace |
| Black diamonds | Black-rated terrain with the best vertical pace |
| Double black diamonds | Double-black-rated terrain with the best vertical pace |
| Terrain park | Terrain park terrain with the best vertical pace |
| Shortest lines | Open lifts with a projected arrival wait under five minutes |

Terrain goals use the terrain each lift serves. A lift gets terrain park status from the terrain park runs it serves or from the lift editor.

From a lift you just rode, vrtIQ only suggests lifts you can reach through the mountain's connection map. If the best goal lift is not directly reachable, the app suggests one open lift you can take first, and names the final goal. Rider recommendations are spread across lifts by capacity so the board does not send everyone to the same chair.

Some lifts have two queue lines, one on each side. When a mountain marks a lift with **two lines** in the admin lift editor, vrtIQ times the left line and the right line separately. **Left and right always mean your left and your right as you ski down toward the bottom of the lift, facing downhill.** The line you are skiing toward is the side the app names. The app shows this hint beside every side pick, voice cues say **Use the left line, on your left as you ski toward the bottom of the lift**, and notifications use the same wording.

When one side is at least one minute faster, the recommendation card, pinned cards, voice cues, notifications, and offline picks name that side. When both lines look even, the app says so and does not name a side. Rider recommendations split across both lines using each side's own wait and half the chair's capacity.

### Offline mode

When the connection drops:

- The board uses the last saved snapshot for your selected mountains.
- The offline label shows when the snapshot was saved.
- A best-lift recommendation can still be picked from the saved board.
- Voice cues still work if the neural voice files or a device voice are already available.
- Wait reports wait on the phone and sync when the connection returns.

A saved board is a snapshot, not live data. It cannot know about a closure that happened after it was cached.

### Battery saver

Battery saver starts when the battery drops below 20% or when the phone's battery saver is on.

In battery saver, vrtIQ:

- Stretches board refreshes and the anonymous presence heartbeat.
- Stops automatic voice preloading and automatic cue preparation.
- Pauses automatic upload of queued wait reports until the battery recovers or you take an action.

Location timing and background behavior also slow down on native phones.

## Where the numbers come from

### Live and recent waits

A wait can be measured in two ways:

- **Passive lift-zone timing:** with location permission, the app times how long it takes to move from the queue-entry area to the chair-load area.
- **Rider reports:** a wait reported from the app, including manual reports in the native app.

Both become anonymous wait observations. Each observation contains only the lift ID, time, wait length in seconds, source, whether it was saved offline, and the queue side (left or right) for lifts with two lines. The forecast engine rejects waits under 15 seconds and over 7,200 seconds as outliers.

### Lift details and ride time

Vertical rise, uphill capacity, and official ride time come from published resort and lift data. Curated facts in `backend/server/lib/liftFacts.js` correct the initial seed and new scraped lifts. Flat-exit notes appear only when a resort or map source verifies them.

Each lift card shows the official ride time and, when available, the current ride time from app rides. The app records an anonymous ride duration when a rider's presence moves from **riding** to **skiing** after unload. The current time is the median of the latest 30 app rides from the last 30 days. The median keeps one stopped chair or one unusually long ride from moving the number much. If there are no app rides yet, the card shows the official time and says so.

### Two-line lifts

A lift has a queue mode: **one line** (the default) or **two lines (left and right)**. Only mountains with a verified two-line layout should turn this on. Left and right are fixed from the rider's view skiing down toward the bottom of the lift, facing downhill. The side is detected on the phone from the same location samples used for queue timing: along the lift line in the downhill direction, a sample to the left is the left line and a sample to the right is the right line. Samples within 1.5 meters of the centerline give no side. The phone locks in the first clear side while you are in the queue so a winding corral does not switch the result. This adds no new GPS polling, sensors, or network calls.

Each line gets the same live, forecast, snow, staleness, and arrival surge rules as a whole lift, using only observations from that side. Whole-lift RFID readings do not tell us which line was used, so they are left out of side waits. If a line has no fresh reports, its wait falls back to the forecast. When queue-mode data is missing or both sides are tied, the board shows both lines and the app does not claim one is faster.

### Open runs and lifts from the resort website

The app shows the resort's own run and lift lists, not a second-hand estimate. The server scraper reads each resort's public trail report page and stores every run it lists: name, open or closed status, difficulty, grooming, night status, snowmaking, uphill status, type, length, comment, features, and any other fields the resort publishes. It also stores every lift: name, type, status, capacity, icons, comments, and extra fields. **Magic Carpet** is a first-class lift type, so carpets show their own label and work with wait timing, routing, and admin edits.

On the **Resorts** tab of **Lift times**, each favorite resort opens to show a **Runs & trails** panel with the open count, a link to the resort report, filters for all, open, and closed runs, and the full details for every run, plus the snow report. Closed runs sit at the bottom of the list. On the **Lifts** tab, open lifts sort first by wait and closed or on-hold lifts sit at the bottom in a compact card. Each open lift card shows the wait, status, queue lines, snow effect, arrival estimate, lift stats, and data source right on the card. The runs that lift serves stay folded under **Runs served** with open runs first, and each run shows its difficulty and **Groomed** or **Not groomed** tag.

For the Summit at Snoqualmie mountains, the scraper reads the public Mountain Report page and uses its trail and lift data for Alpental, Summit West, and Summit Central. The resort report does not list which runs each lift serves, so the app uses the official Summit trail maps for that link. The server refreshes runs and lifts every 15 minutes and keeps the last good report if a refresh fails. New lifts from the website get map zones and starter wait curves. Admins can change the runs page URL and area name in the mountain editor, or sync runs and lifts on demand. Admins can also add runs by hand and edit or delete any run in the mountain admin page. A staff-added run stays when the website runs sync, and it can be linked to the lifts that serve it. A website sync replaces the details of website runs. Because the data rides on the normal board reply, phones make no extra requests and use no extra battery.

Runs and lifts from the resort website are a guide only. Follow all signs, closures, and patrol instructions on the mountain.

### Forecasts for when you arrive

Each lift has a **displayed wait** (what is happening now) and a **predicted arrival wait** (what the model expects when you get to the bottom). Predictions blend:

- Recent live waits, with older reports discounted.
- Historical wait curves for that lift and day type.
- Local time of day and resort demand.
- Snow and weather effects, only when measured reports support them.
- Downhill arrival surges and overflow when a nearby lift closes.
- Optional RFID throughput when a mountain supplies it.

Confidence falls when data is old, sparse, or conflicting. If a lift has no reliable data, the board says so rather than inventing precision.

### Snow and weather

Snow data comes from public sources:

- **Open-Meteo** is the main source for current snow and forecast data.
- **National Weather Service** is a fallback when Open-Meteo is unavailable or rate limited.
- **NRCS SNOTEL** supplies nearby mountain snow data for base depth when available.

Each resort shows new snow in the last 24 hours, base depth, surface conditions, wind, temperature, and a short forecast when data exists. Snow impact appears only when real wait reports at that mountain support it.

### Phone motion on a chair

While you are riding, the native app uses the phone barometer, or GPS elevation when a barometer is not available, to classify the chair as **moving** or **stopped**. A clear stop changes the lift's automatic status after a short delay. The operator's status is the base layer, and automatic status returns to it after 15 minutes without fresh rider signals.

The app sends only the derived state, source, and duration. Raw pressure and altitude readings stay on the phone.

### Data modes and provenance

Look for these labels on lift cards:

- **Live:** backed by fresh measured wait data.
- **Forecast:** estimated from recent and historical data.
- **Operator or automatic status:** whether the lift is open, on hold, or closed.
- **Saved board:** loaded from offline storage, with the saved time shown.
- **Snow effect not measured yet:** no local evidence exists for a snow multiplier.

## Voice cues and notifications

Voice cues and next-lift notifications are off until you turn them on.

### Neural voices

The built-in voices are **Heart** and **Michael**, part of the open-source Kokoro-82M model running on your device with ONNX Runtime. Cue text and audio stay on the phone. After the voice files are downloaded, cues work offline. Clips are cached so repeated cues play at once.

The voice loads after the first screen settles on a suitable connection. It does not load automatically on battery saver, Data Saver, cellular or slow connections, hidden pages, or the landing page. Tapping **Start voice cues** or **Test voice** still loads it on demand. You can choose a device voice as a fallback or as your main voice.

### Notifications

Next-lift notifications are created on the device. They need browser or system notification permission and work best when the app is installed. There is no push server.

### Cue rules

Cues use the same reachable-lift rules as the board. After a ride, they name the next lift you can reach. If the best goal lift needs a connection, the cue tells you to take the first lift and names the final goal.

## Privacy and data

- **No rider account.** The public app does not ask for a name, email, contacts, photos, or payment details.
- **No ads or third-party ad trackers.**
- **Raw location stays on the phone.** GPS coordinates and GPS trails are not sent to the server or stored in the database.
- **Anonymous app key.** The phone creates a random key. The server stores only a daily rotating hash to count app use and active riders.
- **Zero-PII wait reports.** Personal fields are stripped before storage. An anonymized audit log records stripped field names, not values.
- **Local settings.** Resorts, pins, theme, voice choice, notifications, cached board snapshots, cached clips, and the offline queue live on your device.

The full policy is on the [privacy page](https://vrtiq.com/privacy.html). In the app, the same policy is available from the footer.

## Mountain staff

Mountain staff sign in at [vrtiq.com/app/admin](https://vrtiq.com/app/admin). Public riders never need an account.

| Page | Who can use it | What it does |
| --- | --- | --- |
| Mountains & lifts | Managers, operators, viewers | Edit resort and lift details, status, map zones, geofences, next-lift connections, snow data, and RFID keys |
| Analytics | Staff with the right access level | App use, prediction accuracy, live riders on a lift, chair motion, historical wait times by lift, and flagged outliers |
| Contact messages | Super admins | Read messages from the contact form |
| Admin accounts | Super admins | Create managers, operators, and viewers, reset passwords, and issue API keys |
| Docs & API | Super admins | Read this internal guide, the API spec, and manage approved API clients |

Super admins manage every mountain. Managers manage their assigned mountain. Operators can update operational data. Viewers have read-only access.

In the mountain and lift editors, you can type coordinates instead of dragging on the map. Type the center latitude and longitude and select **Create box**. vrtIQ draws a closed box of the standard size around that point. The mountain area box is 2.2 km × 2.2 km. Lift zone boxes are 70 m × 55 m for the queue line, 55 m × 50 m for chair load, and 150 m × 130 m for top unload. Pick the lift zone first, then type its center coordinate. The map stays on screen, and you can drag the points after to change the shape.

On the **Analytics** page, **Historical wait times by lift** shows measured waits from riders, hourly averages, and forecasts for one lift. Pick the lift, a date range, and a local time range. The detailed graph updates when the range changes, and summary tiles show the count of waits, average wait, peak wait, average error, and flagged outliers. The same data is at `GET /api/v1/admin/lifts/:id/wait-history` for signed-in staff with access to that mountain.

## For developers and approved clients

### Locked API

The primary API base is `https://vrtiq.onrender.com/api/v1`. When Render is down or returns a server error, the web app, landing page, and contact form automatically use the Cloudflare Worker backup at `https://vrtiq-api.vrtiq-backup.workers.dev/api/v1`. Both hosts share the same Turso database. The API is not open to the public. Requests to data and ingest routes need one of these:

- **First-party app session:** the web and native apps call `POST /app/session` from an allowed vrtiq.com, Render, Cloudflare backup, localhost, or Capacitor origin. The reply is a short-lived token sent as `X-Vrtiq-App-Token`.
- **Approved API key:** a super admin creates a client under **Admin accounts → API access**. The key is shown once and stored only as a hash. Send it as `X-API-Key`.
- **Staff session:** a signed-in staff bearer token works for data routes while using admin tools.

Each API client has a plan, scopes (`read`, `ingest`), a rate limit, and an optional expiry. Revoke a key at any time in the admin area. A future paid plan can map to the same client records.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/app/session` | First-party origin | Short-lived app token |
| GET | `/resorts` | App token or `read` key | Mountain list with current summary and snow |
| GET | `/board?resorts=alpental,snoqualmie-west` | App token or `read` key | Full board with lifts, waits, forecasts, and snow |
| GET | `/widget/summary?resorts=...` | App token or `read` key | Compact card summary used by the landing page |
| GET | `/tracking/zones` | App token or `read` key | Resort perimeters and lift-area geofences |
| POST | `/routing/recommend` | App token or `read` key | Best reachable lift for a resort or from a lift, plus a goal |
| POST | `/observations/batch` | App token or `ingest` key | Anonymous wait observations, up to 500 per batch |
| POST | `/app/presence` | App token or `ingest` key | Anonymous app presence heartbeat |
| POST | `/contact` | Public, rate limited | Contact message |
| POST | `/integrations/rfid-throughput` | Resort RFID key | RFID throughput input |

Gated routes return `401` with code `api_access_required` when no valid session, key, or staff token is present. API keys with the wrong scope get `403 api_scope_denied`; rate limits return `429 rate_limited`.

### Internal docs and OpenAPI

This page and the OpenAPI 3.1 spec are served only from `GET /api/v1/admin/docs` to a super admin. They are not published on vrtiq.com. The old `/docs/`, `/openapi.json`, `/llms.txt`, and `/llms-full.txt` paths return 404.

### Limits of browser lockdown

A first-party web app must send data to the browser to draw the screen. A determined person can still inspect their own browser traffic. The app-session gate stops casual scraping, open API use, and third-party clients. Strong per-user protection needs rider accounts and a paid access check, which this codebase does not have yet.

### App architecture

The repository has four deployable parts:

- **Landing site:** static HTML, CSS, and small JavaScript files in `landing/`, published at `https://vrtiq.com`.
- **Web app:** React and Vite source in `src/`, built into `/app/` for the landing domain and into `backend/dist/` for Render. It is an installable PWA with a service worker.
- **Primary API:** Express and SQLite or Turso code in `backend/`, served at `https://vrtiq.onrender.com` or from the same origin as the built app.
- **Backup API:** the same Express app in a Cloudflare Worker at `https://vrtiq-api.vrtiq-backup.workers.dev`, with the shared Turso database. Worker Cron Triggers refresh lifts and snow while Render is unavailable, and a GitHub Actions workflow handles migrations, full snow history, and resort runs.

Native Android and iPhone shells in `android/` and `ios/` wrap the web app with Capacitor plugins for background location and barometer access. The repository documentation in `docs/` explains the code layout and content workflow.

## Accuracy and limits

vrtIQ is an independent guide. It is not run by a ski resort and is not an official trail, lift, or avalanche report.

- Wait times and forecasts are estimates. Conditions change faster than any model.
- Snow data depends on public weather services and can lag or be missing.
- Lift closures, safety holds, and trail openings are controlled by the resort. Always follow signs, patrol instructions, and lift operator directions.
- Offline data is a saved snapshot. Check its timestamp before relying on it.
- Phone motion detection is an inference, not a direct connection to the lift.

If a number looks wrong, use your eyes and ask a lift operator. Then send us a note through the [contact page](https://vrtiq.com/contact.html) so we can improve the model.

## FAQ

### Do I need an account?

No. The public app has no sign-up, and riders do not log in.

### Does vrtIQ work without location?

Yes. Choose **Browse without location** and the full board works in fallback mode. Location only adds passive wait timing and nearby-lift suggestions.

### Does it work offline?

Yes, within limits. The app saves the last board snapshot, marks it as offline, shows when it was saved, and queues wait reports for later. Voice cues work offline after the voice files are downloaded. Live conditions need a connection.

### Is vrtIQ free?

Yes. It is free for riders, with no ads and no rider account.

### Which mountains are covered?

Coverage depends on the public mountain list on the board. New mountains are added over time. You can suggest one through the contact page.

### Where can I get help?

Use the [contact page](https://vrtiq.com/contact.html) for bug reports, data questions, and mountain requests. Mountain staff can sign in on the admin page.

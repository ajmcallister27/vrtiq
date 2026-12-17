# vrtIQ documentation

> Learn how vrtIQ works, how to read its wait times and forecasts, how to use voice cues and offline mode, and how to connect to the public API.

Canonical: https://vrtiq.com/docs/
Updated: December 17, 2026
OpenAPI: https://vrtiq.com/openapi.json

vrtIQ is a free, pass-agnostic lift-wait app for skiers and snowboarders. It shows live lift waits, predicts the wait when you reach the bottom, adds snow and weather context, and suggests a reachable next lift for the kind of day you want. Riders do not make an account.

This page explains how to use the app, where the numbers come from, and how developers and AI agents can read or call the public data.

## Quick start

### Use it in a browser

Open [vrtiq.com/app](https://vrtiq.com/app/). No install and no sign-up are needed. On first open, choose **Use my location** or **Browse without location**. You can browse the full board without sharing location.

### Install it on your phone

- **iPhone:** open `vrtiq.com/app` in Safari, tap **Share**, then tap **Add to Home Screen**.
- **Android:** open `vrtiq.com/app` in Chrome, then tap **Install** in the app or the browser install prompt.
- **Native apps:** the Android and iPhone shells are built from the same code and add background lift timing and barometer access. Store release steps are covered in the repository's `STORE_GUIDE.md`.

Installed web apps open straight to **At a glance**, not the landing page.

### Try it without a phone

The [landing page](https://vrtiq.com/#try) has a device lab. It runs the real app inside accurate phone frames for iPhone 15 Pro, Pixel 8, Galaxy S24, and iPhone SE. You can switch light and dark mode, test offline mode and battery saver, and reset the demo. Demo settings use separate in-memory storage and do not change your real app settings.

## Using the app

### At a glance

At a glance is the simple home screen. It shows:

- The **best lift now**, with the wait predicted for when you reach the bottom.
- Your **pinned lifts**, with large waits and current status.
- The local time and any active offline or battery-saver notice.
- One large button to **Lift times & controls**.

All small controls live on **Lift times**, so At a glance stays readable with gloves on.

### Lift times and controls

Lift times holds the full board and every control:

- **Mountains:** pick resorts, compare average waits, open-lift counts, and new snow, and search the full mountain list.
- **Goals:** choose **Balanced**, **Most vert**, **Blue runs**, or **Shortest lines** to change the best-lift recommendation.
- **Lift cards:** see status, wait now, forecast arrival wait, ride time, vertical feet, capacity, snow notes, and the confidence of the data.
- **Pins and alerts:** pin lifts to show them at a glance and set threshold alerts.
- **Voice cues and notifications:** turn on spoken next-lift cues and local notifications in the control cards.
- **Location and background timing:** enable location, choose how to time waits, and open phone settings for background access.
- **Install:** install the app or read manual install steps.

### Goals and next-lift routing

Recommendations only include lifts that are open and reachable from where you are.

| Goal | What it looks for |
| --- | --- |
| Balanced | A mix of vertical pace, short wait, capacity, and ride efficiency |
| Most vert | The most vertical feet per minute of wait plus ride time |
| Blue runs | Blue-rated terrain with the best vertical pace |
| Shortest lines | Open lifts with a projected arrival wait under five minutes |

From a lift you just rode, vrtIQ only suggests lifts you can reach through the mountain's connection map. If the best goal lift is not directly reachable, the app suggests one open lift you can take first, and names the final goal. Rider recommendations are spread across lifts by capacity so the board does not send everyone to the same chair.

### Offline mode

When the connection drops, or when you switch on **Offline mode** in the device lab:

- The board uses the last saved snapshot for your selected mountains.
- The offline label shows when the snapshot was saved.
- A best-lift recommendation can still be picked from the saved board.
- Voice cues still work if the neural voice files or a device voice are already available.
- Wait reports wait on the phone and sync when the connection returns.

A saved board is a snapshot, not live data. It cannot know about a closure that happened after it was cached.

### Battery saver

Battery saver starts when the battery drops below 20%. It can also be simulated in the device lab.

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

Both become anonymous wait observations. Each observation contains only the lift ID, time, wait length in seconds, source, and whether it was saved offline. The forecast engine rejects waits under 15 seconds and over 7,200 seconds as outliers.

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

The voice loads after the first screen settles on a suitable connection. It does not load automatically on battery saver, Data Saver, cellular or slow connections, hidden pages, or the landing-page device demo. Tapping **Start voice cues** or **Test voice** still loads it on demand. You can choose a device voice as a fallback or as your main voice.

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
| Analytics | Staff with the right access level | App use, prediction accuracy, live riders on a lift, chair motion, and flagged outliers |
| Contact messages | Super admins | Read messages from the contact form |
| Admin accounts | Super admins | Create managers, operators, and viewers, and reset passwords |

Super admins manage every mountain. Managers manage their assigned mountain. Operators can update operational data. Viewers have read-only access.

## For developers and agents

### Public API

The public API base is `https://vrtiq.onrender.com/api/v1`. Responses are JSON and larger replies use gzip. There is no API key for public read routes.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/resorts` | Mountain list with current summary and snow |
| GET | `/board?resorts=alpental,snoqualmie-west` | Full board with lifts, waits, forecasts, and snow |
| GET | `/widget/summary?resorts=...` | Compact card summary used by the landing page |
| GET | `/tracking/zones` | Resort perimeters and lift-area geofences |
| POST | `/routing/recommend` | Best reachable lift for a resort or from a lift, plus a goal |
| POST | `/observations/batch` | Anonymous wait observations, up to 500 per batch |
| POST | `/app/presence` | Anonymous app presence heartbeat |
| POST | `/contact` | Contact message, rate limited |
| POST | `/integrations/rfid-throughput` | RFID throughput input, signed with a resort API key |

A machine-readable OpenAPI 3.1 description is at [openapi.json](https://vrtiq.com/openapi.json). Health checks live at `https://vrtiq.onrender.com/health/ready`.

### Agent-friendly files

- [Markdown version of this page](https://vrtiq.com/docs/index.md)
- [llms.txt](https://vrtiq.com/llms.txt): a short map of the site for AI tools
- [llms-full.txt](https://vrtiq.com/llms-full.txt): documentation and field notes in one text file
- [sitemap.xml](https://vrtiq.com/sitemap.xml) and [feed.xml](https://vrtiq.com/feed.xml)

### App architecture

The repository has three deployable parts:

- **Landing site:** static HTML, CSS, and small JavaScript files in `landing/`, published at `https://vrtiq.com`.
- **Web app:** React and Vite source in `src/`, built into `/app/` for the landing domain and into `backend/dist/` for Render. It is an installable PWA with a service worker.
- **API:** Express and SQLite or Turso code in `backend/`, served at `https://vrtiq.onrender.com` or from the same origin as the built app.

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

# App store optimization (ASO) — copy for native builds

**Status:** Copy is ready. Submitting to the App Store and Google Play needs native iOS and Android builds, a Mac with Xcode 26 or later, Android Studio with JDK 21, and store developer accounts. That cannot be completed from this repository's web environment. Use this copy when the native builds are ready. Step-by-step first-app instructions are in `STORE_GUIDE.md` sections 4 and 5. The web app at `vrtiq.com/app` can be installed today as a PWA and should be promoted in the meantime.

## Positioning in stores

**Name:** vrtIQ — live lift waits for Alpental and Summit at Snoqualmie-West. Free, no account, no ads.

**Primary search terms riders use:** lift wait times, lift lines, lift status, Alpental, Snoqualmie, Summit at Snoqualmie, ski report, snow report, ski app, Snoqualmie Pass, West.

**Screenshot order** (all six are in `store-assets/android/` at 1080×1920 and `store-assets/ios/` at 1206×2622, the required iPhone Dynamic Island medium-display size):

1. `screenshot-1-board.png` — Live board: **"See the line before you park."** Shows At a glance with the best lift now, live wait, pinned lift, alerts, and the Lift times link.
2. `screenshot-2-forecast.png` — Arrival forecast: **"Know the wait before you ski to it."** Shows a forecast-labeled lift card beside a live reading, with arrival waits, confidence, and official plus current ride times.
3. `screenshot-3-next-lift.png` — Next lift: **"The best chair you can reach."** Shows the mode picker open over At a glance with all eight goals.
4. `screenshot-4-snow.png` — Snow and status: **"Snow, wind holds, open lifts. One look."** Shows an open lift card with new snow and base depth, plus an on-hold lift and a wind-hold lift in the Lifts tab.
5. `screenshot-5-voice.png` — Voice and hands-free: **"Hear the next call at the top."** Shows Voice settings with Heart selected, the loaded-and-ready status, the cue preview, and Heart and Michael Kokoro neural voices.
6. `screenshot-6-offline.png` — Offline and privacy: **"No account. No ads. Works offline."** Shows At a glance with the Offline · saved pill and the saved pins still on screen.

The screens show the real app UI captured with seeded sample waits and snow, and every image has a visible "Sample data · not live conditions" label. Apple and Google both reject screenshots that misrepresent the app. Keep the sample-data label on any recapture that uses seeded data, and do not show fake wait numbers without it. The landing page uses current app captures in `landing/assets/app-glance-phone.webp`, `app-board-phone.webp`, and `app-board-wide.webp`.

## Apple App Store

| Field | Limit | Copy |
| --- | --- | --- |
| App name | 30 | `vrtIQ: Lift Wait Times` |
| Subtitle | 30 | `Alpental + Snoqualmie waits` |
| Promotional text | 170 | `Live lift waits, arrival forecasts, and the best reachable next lift for Alpental and Summit at Snoqualmie-West. Free. No account.` |
| Keywords | 100 | `alpental,snoqualmie,summit,ski,snowboard,snow,forecast,lines,west,pnw,pass` |

**Description:**

> Less waiting. More laps.
>
> vrtIQ is a free, independent lift-wait board for Alpental and Summit at Snoqualmie-West. See what the wait looks like now, what it is likely to be when you arrive, and which chair to ride next.
>
> LIVE WAITS AND HONEST FORECASTS
> Wait numbers come from rider reports when available. Forecasts are clearly labeled as forecasts. A closed lift is never shown as a zero-minute wait.
>
> THE BEST NEXT LIFT YOU CAN REACH
> After a run, vrtIQ suggests the next reachable chair through open connections. If the Wildside crossover to Central is closed, it will not send you across.
>
> SNOW, STATUS, AND WIND
> Check new snow, base depth, lift status, and wind holds before you leave the lot. Recheck after lunch when lines move.
>
> HANDS-FREE AND OFFLINE
> Voice cues read the next-lift call at the top of the chair. The last saved board works when service drops on the pass.
>
> FREE. NO ACCOUNT. NO ADS.
> No sign-up and no pass required. vrtIQ is pass-agnostic and works for Ikon, Epic, Indy, and day-ticket riders.
>
> INDEPENDENT GUIDE
> vrtIQ is not affiliated with or endorsed by Summit at Snoqualmie or any resort. Always follow resort signs, patrol instructions, and lift operator directions.

**App Review notes (paste into App Review Information):**

> vrtIQ is free, has no ads and no in-app purchases, and needs no account or login. The app shows live lift waits, forecasts, snow, and next-lift suggestions for Alpental and Summit at Snoqualmie-West. The board and voice cues work without location or motion permissions. Location and motion permissions are optional and are used only on the phone for lift timing; raw GPS coordinates, barometer readings, and altitude are never sent. Background location is optional and is explained in the app before the system prompt: the rider taps "Turn on location all the time", chooses "Allow While Using App", then chooses "Change to Always Allow" when iOS asks again (or sets Settings → Privacy & Security → Location Services → vrtIQ → Always). Background location is used only to detect lift-terminal areas and time lift rides automatically, with low-power checks outside resorts and a pause when the phone is still. Voice cues are made on the phone and work offline after installation. The app shows "No open lifts" when lifts are closed. Privacy policy: https://vrtiq.com/privacy.html.

**App privacy answers for this build (must match `landing/privacy.html`):**

- Account: none. No sign-up, name, email, contacts, photos, or payment info.
- Purchases: none. No ads, no in-app purchases, no third-party analytics or crash SDKs.
- Data collection: **Yes** — Usage Data → **Other Usage Data** (anonymous lift IDs, wait times, chair motion summaries, app state) and Identifiers → **Device ID** (the random app key the phone creates; the server keeps only a daily rotating hash). For both: **not linked to the user**, **not used for tracking**, purposes **App Functionality** and **Analytics**.
- Location: **not collected**. Raw GPS coordinates, barometer readings, and altitude stay on the phone and are never sent to the server.
- User ID, Diagnostics, Contacts, Contact Info, Health & Fitness, Purchases, Browsing History, Search History: do not select.
- Tracking: none. Do not enable App Tracking Transparency unless an ad SDK is added later.
- The iOS privacy manifest `ios/App/App/PrivacyInfo.xcprivacy` declares the same two data types (Other Usage Data and Device ID; not linked, not tracking, App Functionality and Analytics). Keep it in sync with the App Privacy answers.

## Google Play

| Field | Limit | Copy |
| --- | --- | --- |
| App name | 30 | `vrtIQ — Lift Wait Times` |
| Short description | 80 | `Live lift waits, forecasts, and snow for Alpental & Snoqualmie West.` |

**Full description:**

> Less waiting. More laps.
>
> vrtIQ is a free, independent lift-wait board for Alpental and Summit at Snoqualmie-West. Check the wait now, the forecast for when you arrive, and the best reachable next chair before you commit to a line.
>
> • Live lift waits from rider reports, with forecasts labeled as forecasts
> • Open lifts, wind holds, new snow, base depth, and status at a glance
> • Next-lift suggestions that follow open connections, including the West to Central crossover
> • Voice cues at the top of the chair
> • Last board works offline on the pass
> • No account, no pass login, no ads, no in-app purchases
>
> vrtIQ is not affiliated with or endorsed by Summit at Snoqualmie or any resort. Always follow resort signs, patrol instructions, and lift operator directions.

**Data safety form (current build; must match `landing/privacy.html`):**

- Collects or shares required data types: **Yes**. Encrypted in transit: **Yes**. Data deletion request mechanism: **No** (no account; no identifier links data to a person).
- **App activity → Other actions:** Collected **Yes**, Shared **No**, Processed ephemerally **No**, **Required**, purposes **App functionality** and **Analytics**. Covers anonymous wait reports (lift ID, time, wait seconds, source, offline flag), chair motion summaries (moving/stopped, source, duration), and app state (resort/lift ID and mode).
- **Device or other IDs:** Collected **Yes**, Shared **No**, Processed ephemerally **No**, **Required**, purposes **App functionality** and **Analytics**. Covers the random app key; the server stores only a daily rotating hash.
- **Location:** do not select. Raw GPS, barometer, and altitude readings stay on the phone and are never sent.
- Do not select Contacts, Personal info, Financial info, Health and fitness, Messages, Photos and videos, Audio, Files, Calendar, App interactions, Search history, Installed apps, Web browsing, Crash logs, Diagnostics, or Other app performance data.
- Background location, precise location (Minimum Scope), and foreground service location declarations are required in Play Console. Use the prepared text and video script in `STORE_GUIDE.md` section 4.7.

**Store listing assets:** ready in `store-assets/`. Includes the feature graphic (`play-feature-graphic-1024x500.png`), six Android phone screenshots (1080×1920), six iPhone screenshots (1206×2622, required iPhone Dynamic Island medium-display size), Play icon (`play-icon-512.png`, 512×512), and App Store icon (`app-icon-1024.png`, 1024×1024). The Xcode project is set to iPhone only (`TARGETED_DEVICE_FAMILY = 1`), so no iPad screenshots are needed. A short video is optional. Recapture the screenshots after any large UI change, and keep the sample-data label when the waits are seeded.

## PWA listing (available now)

Until the native builds ship, use the installable web app as the "app" in every bio and post:

- URL: `https://vrtiq.com/app/`
- Install prompt copy: **"Install vrtIQ on your phone — no store, no account."**
- Manifest name: check `vite.config.js` and `/app/manifest.webmanifest` for the current name, theme color, and icons.
- App stores are not required for the first 90 days. The marketing plan drives traffic to the web app first.

## ASO checklist for the store owner

- [ ] Produce a signed Android app bundle and an iOS archive (exact commands and first-timer steps are in `STORE_GUIDE.md` sections 4.1–4.4 and 5.1–5.3).
- [ ] Test on a real phone: install, location opt-in (While Using → Always / Allow all the time), fallback without location, background timing while locked, offline cache, voice audio in airplane mode, pinned-lift alerts.
- [ ] Confirm the Privacy Policy and Contact links work inside the app and on the web.
- [x] Prepare the store screenshots in the order above with real app screens and a visible sample-data label.
- [ ] Create the App Store Connect and Play Console listings with the copy here, including exact screenshots sizes (see `STORE_GUIDE.md` 4.8 and 5.5).
- [ ] Complete App Privacy and Data safety forms with the current-build answers in `STORE_GUIDE.md` 5.4 and 4.7 (or the matching summary above).
- [ ] Submit for review. Expect at least one round of questions; respond with the Review Notes in `STORE_GUIDE.md` 5.5 and the demo notes above.
- [ ] After approval, add store links to the landing page and social bios, then update the pinned posts.

## Do not do

- Do not use resort logos or trail maps, and do not put resort names in the app icon or in screenshot headline copy. The real app UI shows the resorts it covers.
- Do not put "official" or resort names in the app title. Use resort names in the subtitle and description only to describe coverage.
- Do not buy keyword-stuffed descriptions or fake reviews. Both stores penalize it.
- Do not claim "real-time" if waits are inferred or forecast. "Live waits" refers to the board state; keep the measured/forecast distinction visible in the app and listing.

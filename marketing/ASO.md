# App store optimization (ASO) — copy for native builds

**Status:** Copy is ready. Submitting to the App Store and Google Play needs native iOS and Android builds, a Mac with Xcode, Android Studio/JDK, and store developer accounts. That cannot be completed from this repository's web environment. Use this copy when the native builds are ready. The web app at `vrtiq.com/app` can be installed today as a PWA and should be promoted in the meantime.

## Positioning in stores

**Name:** vrtIQ — live lift waits for Alpental and Summit at Snoqualmie-West. Free, no account, no ads.

**Primary search terms riders use:** lift wait times, lift lines, lift status, Alpental, Snoqualmie, Summit at Snoqualmie, ski report, snow report, ski app, Snoqualmie Pass, West.

**Screenshot order:**

1. Live board: **"See the line before you park."** Show the real Alpental and West board.
2. Arrival forecast: **"Wait now vs. wait when you arrive."** Show a lift card with both numbers and the measured/forecast label.
3. Next lift: **"The best chair you can actually reach."** Show the glance screen or next-lift recommendation.
4. Snow and status: **"Snow, wind holds, and open lifts at a glance."** Show snow summary and an on-hold lift.
5. Voice and hands-free: **"Hear the next call at the top of the chair."** Show the voice panel and mention Kokoro voices.
6. Offline and privacy: **"No account. No ads. Last board works offline."** Show the offline state.

Use real app screenshots from `landing/assets/app-board-phone.webp` or a fresh device capture. Apple and Google both reject screenshots that misrepresent the app. Do not show fake wait numbers in store images unless they are labeled as sample data.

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

> vrtIQ is free and has no in-app purchases and no account sign-up. The app shows lift waits, forecasts, snow, and next-lift routing for two ski areas. No login is needed for review. The privacy policy is at https://vrtiq.com/privacy.html. Location and motion permissions are optional and are used only for on-device queue timing and heartbeats; the app works with "While Using" or without location permission. Background location is optional and explained in the app before the system prompt.

**App privacy answers to confirm against the final native build:**

- Account: none. No sign-up.
- Purchases: none.
- Location: optional. The app stores no raw GPS coordinates on the server (confirm against the current privacy page and native code before submission).
- Diagnostics/usage: only what the native build and any analytics SDK actually collect. Do not declare "Data Not Collected" if an SDK collects device identifiers.
- Tracking: none. Do not enable App Tracking Transparency unless an ad SDK is added later.

## Google Play

| Field | Limit | Copy |
| --- | --- | --- |
| App name | 30 | `vrtIQ — Lift Wait Times` |
| Short description | 80 | `Live lift waits for Alpental & Snoqualmie West. Free, no account.` |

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

**Data safety form:** Answer from the final native build, not from this document. The app has no account. Location and motion are optional; confirm whether any data leaves the device and whether it is ephemeral. Keep the Play Data safety form and the in-app privacy page consistent.

**Store listing assets still needed:** feature graphic 1024×500, phone screenshots (minimum 2, use 4–6), 512×512 icon, short video if available. The existing `landing/pwa-512x512.png` is a candidate icon; review it at small sizes.

## PWA listing (available now)

Until the native builds ship, use the installable web app as the "app" in every bio and post:

- URL: `https://vrtiq.com/app/`
- Install prompt copy: **"Install vrtIQ on your phone — no store, no account."**
- Manifest name: check `vite.config.js` and `/app/manifest.webmanifest` for the current name, theme color, and icons.
- App stores are not required for the first 90 days. The marketing plan drives traffic to the web app first.

## ASO checklist for the store owner

- [ ] Produce signed iOS and Android builds (see the native build script and Capacitor config).
- [ ] Test on a real phone: install, location opt-in, fallback without location, offline cache, voice audio.
- [ ] Confirm the Privacy Policy and Contact links work inside the app and on the web.
- [ ] Prepare the store screenshots in the order above with real data.
- [ ] Create the App Store Connect and Play Console listings with the copy here.
- [ ] Complete App Privacy and Data safety forms from the actual build.
- [ ] Submit for review. Expect at least one round of questions; respond with the demo notes above.
- [ ] After approval, add store links to the landing page and social bios, then update the pinned posts.

## Do not do

- Do not use resort logos, trail maps, or names in the app icon or store screenshots.
- Do not put "official" or resort names in the app title. Use resort names in the subtitle and description only to describe coverage.
- Do not buy keyword-stuffed descriptions or fake reviews. Both stores penalize it.
- Do not claim "real-time" if waits are inferred or forecast. "Live waits" refers to the board state; keep the measured/forecast distinction visible in the app and listing.

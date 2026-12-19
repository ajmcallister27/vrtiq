# vrtIQ Release Guide: `/app`, Offline Voice, Battery-Aware Tracking, Android, and iPhone

This guide covers the steps that need your accounts or a Mac. Everything that could be prepared in this workspace is already done and listed in the status table. Your personal checklist of the steps still to do is in `TODO.md`.

## Status at a glance

| Item | Status | Where / what is left |
| --- | --- | --- |
| Landing page on `https://vrtiq.com` | Ready | Static files in `landing/`. Push to `master` deploys them with GitHub Pages. |
| App on `https://vrtiq.com/app/` | Ready | `npm run build:landing` builds the React app with base `/app/` and API base `https://vrtiq.onrender.com/api/v1`. The GitHub Pages workflow runs it automatically and publishes `landing/app/` with the landing page. Old links redirect to `/app/...`. No DNS changes needed. |
| Realistic voice | Ready, no key needed | Built-in **Heart** and **Michael** Kokoro neural voices (`af_heart`, `am_michael`) run in a Web Worker with ONNX Runtime WASM from bundled files in `public/voice/` (~89 MB quantized model). Free, unlimited, private, and offline after first load. Voice cues and notifications start off. Device voices stay as fallback. |
| Background lift timing and battery | Code ready; test on phones | Native shells use the patched background-geolocation plugin: slow balanced checks outside resorts, 10 s / 20 m accurate checks near terminals, automatic pause when stationary on iOS, and paused/slowed polling in the app when hidden or in battery saver. Render and GitHub Pages hosts need no new keys. |
| Android app | Debug APK and unsigned release AAB previously built | Rebuild after these changes (`npm ci`, `npm run build:native`, `npx cap sync android`, `./gradlew assembleDebug`). A store upload needs your signing key. Device/emulator testing and Play Console steps remain. |
| iPhone app | Xcode project synced and checked here | Cannot compile on Linux. Build and archive on a Mac with Xcode, then test background timing on a real iPhone. |
| Store graphics and screenshots | Ready | `store-assets/` has Play icon, feature graphic, six Android screenshots (1080×1920), six iOS screenshots (1320×2868), and App Store icon (1024×1024). Screenshots show the current app with labeled sample data. |
| Contact form | Code ready, email key needed | `https://vrtiq.com/contact.html` saves messages for the super admin dashboard. Set `RESEND_API_KEY` in Render to forward them to `ajmcallister27@gmail.com`. See `TODO.md` section 1. |
| Privacy policy for stores | Ready | `https://vrtiq.com/privacy.html` (source: `landing/privacy.html`). |

---

## 1. How the sites are arranged

- **`https://vrtiq.com`** is the landing page, served from `landing/` by GitHub Pages. It links to `/app/`, shows `vrtiq.com/app` in the browser mockup, and explains the offline neural voice. Old `/admin`, `/glance`, and `/login` links redirect to `/app/...`; the old At a glance link is gone.
- **`https://vrtiq.com/app/`** is the web app. `.github/workflows/gh-pages.yml` runs `npm ci` and `npm run build:landing` on every push to `master`, then publishes `landing/`. The build sets `base: '/app/'` and API base `https://vrtiq.onrender.com/api/v1`, and creates route copies (`lifts`, `contact`, `privacy`, `glance`, `admin`, `admin/analytics`, `admin/contact`, `admin/accounts`, `login`) for direct links. The `/app/` PWA manifest uses scope and start URL `/app/`, so the installed app opens to At a glance. Its service worker caches the app shell and the voice files (cache `vrtiq-voice-assets-v1`).
- **Old `/app` worker cleanup:** `landing/sw.js` and `landing/registerSW.js` only unregister the old root-scope worker and clear old root caches. They leave the `/app/` worker and the offline voice cache alone.
- **API and Render app:** the `vrtiq` Render service runs `backend/`. It serves the API at `https://vrtiq.onrender.com/api/v1` and can also serve a built app at `https://vrtiq.onrender.com/` from `backend/dist/`. After changing `src/`, run `npm run build:render` and commit `backend/dist/` if you want that Render-served copy refreshed. Native shells and `/app/` call the Render API URL directly. CORS already allows `vrtiq.com` and `*.vrtiq.com`.
- **No custom domain or DNS step is needed.** `app.vrtiq.com` is not used.

### Deploy check

1. Push to `master`.
2. In GitHub → **Actions**, wait for **Deploy landing page and app to Pages** to finish.
3. Check:

```bash
curl -f https://vrtiq.com/
curl -f https://vrtiq.com/app/
curl -f https://vrtiq.com/app/manifest.webmanifest
curl -f https://vrtiq.onrender.com/health/ready
```

4. Open `https://vrtiq.com/app/` in a browser. Confirm the manifest shows `"scope":"/app/"` and `"start_url":"/app/"`. Click **Open the app** on the landing page and confirm it goes to `https://vrtiq.com/app/`. Open `https://vrtiq.com/admin` and confirm it lands on `https://vrtiq.com/app/admin`.

---

## 2. Offline neural voice

The default voice is bundled with the app; there is nothing to buy, connect, or configure.

- **Model:** `public/voice/model/onnx/model_quantized.onnx` (Kokoro-82M quantized, ~89 MB), `public/voice/model/voices/af_heart.bin` (Heart) and `am_michael.bin` (Michael), plus `config.json` and tokenizer files.
- **Runtime:** `public/voice/ort/ort-wasm-simd-threaded.jsep.wasm` + `.mjs`, using `kokoro-js` bundled at `src/lib/kokoro.web.js`. The Web Worker is `src/lib/kokoroWorker.js`; the UI client is `src/lib/neuralVoice.js`. Cue wording lives in `src/lib/cues.js`.
- **Privacy:** cue text is processed on the device and is not sent to a server or a voice provider. There is no server voice route and no API key.
- **Preload and caching:** the chosen neural voice loads after the first screen settles on Wi-Fi. The automatic download is skipped on battery saver, data saver, slow or cellular connections, hidden pages, and the landing page demo; tapping **Start voice cues** or **Test voice** still loads it. The start cue and the current next-lift cue are made in advance, and made cue clips are kept on the device (IndexedDB plus browser and service worker caches), so later opens and repeated cues play at once. The first load takes longer while the model loads and makes those first clips. Native apps bundle the files locally. The app falls back to the device voice if the neural voice fails or cannot load.
- **Size:** the voice is about 89 MB on first use; it is cached once and works offline after that. Keep `public/voice/` in the build and keep the `vrtiq-voice-assets-v1` cache when editing the landing cleanup scripts.
- **Test in the app:** open **Lift times → Settings → Voice cues**, then open **Voice settings**. The picker shows **Heart** and **Michael** under **Neural voices · offline & unlimited** first, with **Device voices** below. There is one play button, **Test voice**. It plays the cue shown in the preview (the current board cue, or the no-open-lift message when no lift fits). When the card says the voice is loaded and ready, **Start voice cues**, **Test voice**, and live cues play at once. On the web app, after the first load switch off the network and test again.

---

## 3. Background lift timing and battery

### Native apps (full background timing)

The native shells keep location timing alive with a foreground service (Android) or the `location` background mode (iOS), after the rider grants background location permission.

- **Adaptive watcher:** outside a resort the app asks for balanced accuracy, a 60 s interval, a 50 m displacement, and automatic pause when stationary on iOS. Once a sample enters a resort perimeter, it restarts the watcher with high accuracy, a 10 s interval, and a 20 m displacement for lift-terminal timing. Crossing back outside restores the low-power settings.
- **Plugin patch:** `patches/@capacitor-community+background-geolocation+1.3.2.patch` replaces the plugin's hardcoded 1 s high-accuracy request with these options on Android (`LocationRequest.Builder`) and iOS (`kCLLocationAccuracyHundredMeters` / `kCLLocationAccuracyNearestTenMeters`, `pausesLocationUpdatesAutomatically`, `activityType = .fitness`). `npm ci` runs `postinstall` → `patch-package`, so rebuild the native apps to pick it up.
- **Battery saver in the app:** board refresh slows from 20 s to 60 s, At a glance slows from 30 s to 60 s, presence heartbeats slow outside a ride, background voice cues pause, the automatic neural voice download is skipped, and queued observations stay on the phone until battery is back or you refresh in the app. All polling skips ticks while the page is hidden, and resumes when it becomes visible. The service worker precaches only the public shell and fonts; the voice worker and admin bundle load on demand, and the backend builds board data with parallel queries and gzip for larger JSON replies.
- **Browser PWA:** mobile browsers pause page location updates when the page is hidden, so the web app cannot guarantee true background timing. While it is open it uses coarse location outside resorts and GPS inside them. Use the debug native build for the full background experience.

### Test on a phone

1. Rebuild and sync (after `npm ci`, which installs the patch):

   ```bash
   npm run build:native
   npx cap sync
   ```

2. Install the debug Android APK or run the iOS build on a device.
3. Grant location **Always** (background), start lift timing, then lock the screen or switch apps for 10–15 minutes while moving between areas. Confirm wait reports sync or queue as expected and no raw coordinates leave the phone.
4. Check Android's foreground-service notification and iOS's location indicator stay visible while tracking is active.
5. Watch battery use over a normal session and confirm battery saver under 20% pauses background voice cues and slows refresh.

---

## 4. Android: build, test, and publish to Google Play

### Build and test

Requirements: JDK 21, Android SDK Platform 36, Build-Tools 36.0.0 (Android Studio's SDK Manager installs these), and `ANDROID_HOME` or `android/local.properties` pointing to the SDK.

```bash
npm ci
npm run build:native
npx cap sync android
cd android && ./gradlew assembleDebug
```

Install `android/app/build/outputs/apk/debug/app-debug.apk` with `adb install -r ...` and test on a real phone:

- board loads live data from Render;
- allow location **While using** and then **Allow all the time** for background timing;
- open **Voice cues**, confirm **Heart** or **Michael** is selected, and test both cues; test again in airplane mode;
- test background tracking with the screen locked, battery saver, offline queueing, pinned lifts, and the At a glance tab.

### Create your upload key and sign the release bundle

Keep the keystore and passwords outside the repository and back them up. If you lose the upload key, ask Google Play to reset it.

```bash
keytool -genkeypair -v \
  -keystore vrtiq-upload.jks \
  -alias vrtiq \
  -keyalg RSA -keysize 2048 -validity 10000
```

Set these in your shell or `~/.gradle/gradle.properties`:

```properties
VRTIQ_ANDROID_KEYSTORE=/absolute/path/to/vrtiq-upload.jks
VRTIQ_ANDROID_KEYSTORE_PASSWORD=your-store-password
VRTIQ_ANDROID_KEY_ALIAS=vrtiq
VRTIQ_ANDROID_KEY_PASSWORD=your-key-password
```

Build and verify:

```bash
cd android
./gradlew bundleRelease
jarsigner -verify app/build/outputs/bundle/release/app-release.aab
```

Before every release: bump `versionCode` and `versionName` in `android/app/build.gradle`, run `npm run build:native && npx cap sync android`, then rebuild and sign. `AndroidManifest.xml` sets `allowBackup="false"` and `dataExtractionRules="@xml/data_extraction_rules"`, and `res/xml/data_extraction_rules.xml` excludes app data from cloud backup and device transfer.

### Google Play Console walkthrough

1. **Developer account:** Sign up at <https://play.google.com/console> (one-time US$25 fee, identity verification).
2. **Create app:** name `vrtIQ — Ski Lift Wait Times` (or `vrtIQ`), English (United States), **App**, **Free**.
3. **App content** (Policy → App content):
   - **Privacy policy:** `https://vrtiq.com/privacy.html`.
   - **App access:** "All functionality is available without special access." The public app has no login. The `/app/admin` staff area is optional; add staff credentials only if a reviewer asks. Admin is split into Mountains & lifts (`/app/admin`), Analytics (`/app/admin/analytics`), Contact messages (`/app/admin/contact`), and Admin accounts (`/app/admin/accounts`).
   - **Ads:** "No, my app does not contain ads."
   - **Content rating and target audience:** complete the questionnaire; sports/weather app, not for children under 13.
   - **Data safety:** match `landing/privacy.html` for the real build:
     - No account, name, email, contacts, payment info, health info, or photos.
     - Location is processed on the phone for lift geofences. Raw coordinates and raw pressure/altitude are not sent to the server. Follow Play's current definitions if declaring on-device location use; do not describe it as shared.
     - The app sends a random app key that the server hashes and rotates daily, plus anonymous lift IDs, wait times, and chair motion summaries. These are used for app functionality and aggregate analytics, not linked to an identity, and not sold.
     - Voice cues are generated on the device. Cue text is not sent to a voice provider.
   - **Location permissions declaration:** because the manifest requests `ACCESS_BACKGROUND_LOCATION`, explain: "vrtIQ uses background location only after the rider grants permission to detect lift-terminal areas while riding so waits are timed automatically without manual reports. Raw location stays on the device and is not uploaded." Record a short video showing the permission prompt, background recording, and use on a device. Also complete the foreground-service location declaration (`FOREGROUND_SERVICE_LOCATION`).
   - **Notifications:** declare notification permission for pinned-lift alerts (app functionality).
4. **Store listing:**
   - Short description: `Live ski lift waits, snow, and the best next lift before you drop in.`
   - Full description: use the landing copy. Mention live waits, forecasts, snow, At a glance, the realistic offline voice, offline board, and that location stays on-device. Do not promise features that are not in the build.
   - App icon: `store-assets/play-icon-512.png`; feature graphic: `store-assets/play-feature-graphic-1024x500.png`.
   - Phone screenshots: all six files in `store-assets/android/` (`screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png`; 1080×1920, sample data labeled).
   - Category **Sports** (or Weather); contact `ajmcallister27@gmail.com`; support `https://vrtiq.com/contact.html`; website `https://vrtiq.com`; privacy policy `https://vrtiq.com/privacy.html`.
5. **Testing and release:** upload the signed AAB to **Testing → Internal testing** first. New personal developer accounts must run a closed test with the required testers for 14 days (check Play Console for the current count). When eligible, apply for production, create a release, roll out, and send for review. Answer background-location questions with the video and privacy policy.

---

## 5. iPhone: build, test, and publish to the App Store

### Build on a Mac with Xcode

1. Install **Xcode** from the Mac App Store, open it once, install the iOS platform components, and install Node 24.22.1.
2. Build and sync:

```bash
npm ci
npm run build:native
npx cap sync ios
npx cap open ios
```

   `npx cap open ios` opens `ios/App/App.xcodeproj`. Capacitor 8 uses Swift Package Manager; no CocoaPods step is needed. `npm ci` applies the low-power location patch before the native sync.

3. In Xcode, select **App** → **Signing & Capabilities**, set **Team**, and confirm bundle ID `com.vrtiq.app`. `UIBackgroundModes = location` is already in `Info.plist`. `App/PrivacyInfo.xcprivacy` is included in the app target resources and declares required-reason APIs (UserDefaults, file timestamp, disk space, system boot time) with no tracking and no collected data.
4. Test on a simulator, then a real iPhone for real behavior:
   - allow location **While Using**, then **Always** for background checks;
   - test the live board, At a glance, **Voice cues** with Heart or Michael (including airplane mode), and offline mode;
   - check chair-motion detection (barometer needs a real device) and background timing with the screen locked;
   - check battery use and that iOS pauses stationary updates outside resorts.
5. Increase **Build** (`CFBundleVersion`) for each upload. `MARKETING_VERSION` is 1.0.0.

### Archive, upload, and App Store Connect

1. In Xcode choose **Any iOS Device (arm64)** → **Product → Archive** → **Distribute App → App Store Connect → Upload**.
2. Wait for processing in App Store Connect → TestFlight, add yourself as an internal tester, install via TestFlight, and repeat the device checks. Keep `ITSAppUsesNonExemptEncryption = false` (standard HTTPS only).
3. **Apple Developer Program:** join at <https://developer.apple.com/programs/> (US$99/year), complete agreements, tax, and banking.
4. **Create the app record:** iOS, name `vrtIQ` (or `vrtIQ — Lift Wait Times`), English (U.S.), bundle ID `com.vrtiq.app`, SKU `vrtiq-ios-001`.
5. **App information:** privacy policy URL `https://vrtiq.com/privacy.html`; category Sports; age rating questionnaire; app icon is in the build (`store-assets/app-icon-1024.png` for reference).
6. **App Privacy:** raw location and sensor data are processed on-device and not collected. Anonymous wait reports and the daily rotating app key, if reported, should match the policy (not linked to the user, not used for tracking, no advertising, no data sold).
7. **Screenshots:** all six files in `store-assets/ios/` (`screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png`; 1320×2868, sample data labeled).
8. **Version information:** subtitle `Skip the lift line`; description based on the landing copy (mention offline neural voice cues, live waits, forecasts, snow, At a glance, offline board); keywords `ski, lift, wait time, snow, snowboard, resort, line, forecast`; support URL `https://vrtiq.com/contact.html`; support email `ajmcallister27@gmail.com`.
9. **App Review notes:** explain background location: "vrtIQ uses background location only after permission to keep low-power lift-terminal checks while riding so wait times are timed without manual reports. Location uses coarse checks outside resorts and pauses when stationary. Raw location never leaves the phone. No login is needed." Mention that data may show "No open lifts" when lifts are closed.
10. **Submit for review.** Answer any background-location or privacy questions with the clarification and updated build if needed.

---

## 6. Files and URLs to keep handy

| Item | Path / URL |
| --- | --- |
| Landing page source | `landing/index.html`, `landing/styles.css`, `landing/app.js`, `landing/emulator.js` |
| Landing images and app screenshots | `landing/assets/` |
| Privacy policy | `landing/privacy.html` → `https://vrtiq.com/privacy.html` |
| App at `/app/` | `npm run build:landing` → `landing/app/` (generated in CI) |
| Old service worker cleanup | `landing/sw.js`, `landing/registerSW.js` |
| App build for Render | `backend/dist/` (generate with `npm run build:render`) |
| Render API base | `https://vrtiq.onrender.com/api/v1` |
| Offline neural voice | `public/voice/`, `src/lib/neuralVoice.js`, `src/lib/kokoroWorker.js`, `src/lib/kokoro.web.js`, `src/lib/cues.js` |
| Low-power location patch | `patches/@capacitor-community+background-geolocation+1.3.2.patch` |
| Android debug APK | `android/app/build/outputs/apk/debug/app-debug.apk` |
| Android release AAB | `android/app/build/outputs/bundle/release/app-release.aab` |
| iOS Xcode project | `ios/App/App.xcodeproj` |
| Store graphics | `store-assets/play-icon-512.png`, `store-assets/play-feature-graphic-1024x500.png`, `store-assets/app-icon-1024.png` |
| Play screenshots | `store-assets/android/`: `screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` |
| App Store screenshots | `store-assets/ios/`: `screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` |

## 7. Known limits and remaining checks

- **Contact form email forwarding:** messages are saved for the super admin right away. Email forwarding to `ajmcallister27@gmail.com` turns on after you add `RESEND_API_KEY` in Render (see `TODO.md` section 1).
- **Offline voice:** the `/app/` PWA and local builds were tested with real Kokoro synthesis (Heart and Michael), including a new cue while offline after the first load. On the web app the first load needs a connection; native builds bundle the voice. The first load is ~89 MB. Test on physical phones before release.
- **Background timing:** native plugin options compile and unit tests cover the option choices and sample filtering, but the workspace has no Android emulator or iPhone. Real background and battery behavior must be tested on physical devices.
- **Android:** debug APK and unsigned release AAB are built from this repo; rebuild after the plugin patch. They were not installed or run on an emulator/device in this Linux workspace.
- **iPhone:** project syncs and checks pass, but Xcode cannot run on Linux. Build, TestFlight, and review require a Mac and Apple account.
- **Store policies:** Google Play and Apple change forms and rules from time to time. Follow the current prompts in each console and make the privacy answers match `landing/privacy.html` and the real build.

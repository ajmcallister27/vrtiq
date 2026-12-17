# vrtIQ Release Guide: App Domain, ElevenLabs, Android, and iPhone

This guide covers the steps that need your accounts or a Mac. Everything that could be prepared in this workspace is already done and listed in the status table. Your personal checklist of the steps still to do is in `TODO.md`.

## Status at a glance

| Item | Status | Where / what is left |
| --- | --- | --- |
| Landing page on `https://vrtiq.com` | Ready | Static files in `landing/`. GitHub Pages workflow now deploys this folder. Push to `master` deploys it. |
| App on `https://app.vrtiq.com` | Code ready, domain step needed | The web app is copied to `backend/dist/` and served by the Render service at `https://vrtiq.onrender.com/` right away. Add the custom domain in Render and one DNS `CNAME` record to finish `app.vrtiq.com`. See section 2. |
| Realistic voices with ElevenLabs | Code ready, API key needed | Server proxy at `/api/v1/voice/config` and `/api/v1/voice/speak` uses `ELEVENLABS_API_KEY`. Add the key in Render (and Freebuff project secrets for local tests). Device voices are the fallback when no key is set. See section 1. |
| Android app | Debug APK and unsigned release AAB built here | `android/app/build/outputs/apk/debug/app-debug.apk` (4.7 MB) and `android/app/build/outputs/bundle/release/app-release.aab` (3.5 MB, unsigned). A store upload needs your signing key. Device/emulator testing and Play Console steps remain. See section 3. |
| iPhone app | Xcode project synced and checked here | Cannot compile on Linux. Build and archive on a Mac with Xcode. See section 4. |
| Store graphics and screenshots | Ready | `store-assets/` has Play icon, feature graphic, Android screenshots (1080×1920), iOS screenshots (1320×2868), and App Store icon (1024×1024). |
| Contact form | Code ready, email key needed | `https://vrtiq.com/contact.html` saves messages for the super admin dashboard. Set `RESEND_API_KEY` in Render to forward them to `ajmcallister27@gmail.com`. See `TODO.md` section 1. |
| Privacy policy for stores | Ready | `https://vrtiq.com/privacy.html` (source: `landing/privacy.html`). |

---

## 1. Connect ElevenLabs voices

The app calls ElevenLabs from the server, never from the browser. Your key stays in server environment variables.

1. Create an ElevenLabs account or sign in at <https://elevenlabs.io/app/sign-up?platform=api>.
2. Open **Developers → API Keys** (or <https://elevenlabs.io/app/api-keys>) and create a key. Give it **Text to Speech** access and, if you want a safety cap, a monthly credit limit. Copy the key once; it is shown only at creation.
3. Add the key to the production server:
   - Open the Render dashboard and select the **vrtiq** web service.
   - Open **Environment** and add `ELEVENLABS_API_KEY` with your key as the value.
   - Optional: `ELEVENLABS_MODEL_ID` is already set to `eleven_v4_turbo` in `render.yaml`. You can override it with `eleven_v4` for maximum quality (slower, higher cost per character) or `eleven_flash_v2_5` for the lowest cost.
   - Save. Render redeploys the service.
4. Optional for local testing in this workspace: save the same key as `ELEVENLABS_API_KEY` in Freebuff under **Settings → Project settings → Secrets**, and put it in a local `.env` file (never commit it).
5. Check the live setup:

```bash
curl -s https://vrtiq.onrender.com/api/v1/voice/config
```

You should see `"configured":true`, `"provider":"elevenlabs"`, and a list of voices. Open the app, open **Voice cues** settings, and pick a voice. The panel lists **ElevenLabs realistic voices** first and **Device voices** below. Tap **Test next lift** to hear a cue.

### Notes about ElevenLabs

- The default model is `eleven_v4_turbo`: ElevenLabs' real-time voice model, about 100 ms median latency and high quality. The request asks for `mp3_44100_128`.
- The server asks `/v2/voices` for premade voices, lists English voices first, and keeps up to 18 choices. If the voice list request fails, it uses a built-in list of default voices.
- Cues repeat a lot, so the server keeps generated audio in memory for 24 hours and limits each client to 40 new clips per 10 minutes. Text is capped at 400 characters. The API key never appears in a response or in browser code.
- If ElevenLabs fails, is busy, or the network drops, the app automatically plays the cue with the best device voice. The browser test covers this fallback.
- ElevenLabs pricing changes over time. At the time of writing, the Free plan gives about 10,000 credits a month (20,000 on Turbo-class models) and is for non-commercial use. Check <https://elevenlabs.io/pricing/api> for current limits and upgrade before a commercial launch. Voice Library voices are not available through the API on Free.
- The live app was not called with a real ElevenLabs key in this workspace because no key was present. Local tests used a mocked ElevenLabs API and checked request shape, caching, rate limits, validation, and CORS.

---

## 2. Move the app to `app.vrtiq.com` and put the landing page on `vrtiq.com`

### How the sites are arranged

- **`https://vrtiq.com`** is the new landing page. It is a static site in `landing/`. The GitHub Pages workflow (`.github/workflows/gh-pages.yml`) uploads that folder on every push to `master`. The old app service worker is replaced by a cleanup worker (`landing/sw.js`), and old `/admin`, `/glance`, and `/login` links redirect to `https://app.vrtiq.com`.
- **`https://app.vrtiq.com`** is the web app and API, served by the existing Render web service. Run `npm run build:render` after frontend changes and commit `backend/dist/`. The Express server serves the app at `/` and the API at `/api/v1` on the same origin.
- **`https://app.vrtiq.com` also works at `https://vrtiq.onrender.com`** right now, before the custom domain is added. Native app builds use `https://vrtiq.onrender.com/api/v1` until you switch them after the domain is live.

### Finish the `app.vrtiq.com` domain (one time)

1. Open the Render dashboard → **vrtiq** service → **Settings** → **Custom Domains** → **Add Custom Domain**.
2. Enter `app.vrtiq.com`. Render shows a DNS record, usually:

   | Type | Name / Host | Value |
   | --- | --- | --- |
   | `CNAME` | `app` | `vrtiq.onrender.com` |

   If Render shows a `TXT` verification record, add that too.
3. Add the `CNAME` record at the DNS provider that controls `vrtiq.com`. **Do not change the existing apex `A` records for `vrtiq.com`**; they keep the landing page on GitHub Pages.
4. Wait for Render to show **Verified** and issue the HTTPS certificate. Then check:

```bash
curl -f https://app.vrtiq.com/health/ready
curl -f https://app.vrtiq.com/api/v1/resorts
```

Open `https://app.vrtiq.com/` and `https://vrtiq.com/`. The landing buttons link to `https://app.vrtiq.com/`.

### Verify after each deploy

```bash
curl -f https://vrtiq.com/
curl -f https://vrtiq.com/privacy.html
curl -f https://vrtiq.onrender.com/health/ready
curl -s https://vrtiq.onrender.com/api/v1/voice/config
```

Check that the landing page shows live wait cards (or an honest "No open lifts" state when mountains are closed), and that the app opens at the Render URL immediately and at `app.vrtiq.com` once DNS is active. The backend CORS rules allow `vrtiq.com`, any `*.vrtiq.com` subdomain, Capacitor origins (`capacitor://localhost`, `ionic://localhost`), and local development origins, so the landing page can read live data and native builds can call the API even if `CORS_ALLOWED_ORIGINS` only lists older domains.

### Future web updates

- Landing page: edit files in `landing/`, commit, and push to `master`. GitHub Pages deploys it.
- App: after changing `src/`, run `npm run build:render` and commit `backend/dist/` with the source. Render serves the new files after its automatic deploy.
- Native apps: after changing `src/`, run `npm run build:native` and `npx cap sync`, then rebuild for each store (sections 3 and 4).

---

## 3. Android: build, test, and publish to Google Play

### What was built and checked here

The workspace installed JDK 21 and Android SDK 36, then ran:

```bash
npm run build:native
npx cap sync android
cd android
./gradlew assembleDebug
./gradlew bundleRelease
```

Results:

- `android/app/build/outputs/apk/debug/app-debug.apk` — signed with the debug key, 4.7 MB. Checked with `aapt2` and `apksigner`:
  - package `com.vrtiq.app`, versionName `1.0.0`, versionCode `1`
  - minSdk 24 (Android 7.0), targetSdk 36, compileSdk 36
  - permissions: internet, coarse/fine/background location, foreground service + location, notifications
  - bundled web assets contain the native API base `https://vrtiq.onrender.com/api/v1`
  - app label `vrtIQ`; adaptive and legacy icons replaced with the vrtIQ mountain logo
- `android/app/build/outputs/bundle/release/app-release.aab` — unsigned release bundle built successfully. Sign it with your upload key before upload.
- Not done here: installing on an Android emulator or real device (no emulator or device was attached). The shared web UI passed browser tests at phone sizes (360×640 and 390×844). Do a real device test before submitting.

### Run and test on an Android device

1. On the phone, turn on **Developer options → USB debugging** and connect it by USB.
2. Install the debug build:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

3. Open **vrtIQ**. Test:
   - board loads live data from Render;
   - allow location "While using the app", then try "Allow all the time" if you want background lift-area checks;
   - open **Voice cues** settings, select an ElevenLabs voice (after section 1), tap **Test next lift** and **Test no open lifts**;
   - test offline mode, pinned lifts, and the Glance tab.
4. To rebuild after changes:

```bash
npm ci
npm run build:native
npx cap sync android
cd android && ./gradlew assembleDebug
```

Requirements for a new machine: JDK 21, Android SDK Platform 36, Build-Tools 36.0.0 (Android Studio's SDK Manager installs these), and `ANDROID_HOME` or `android/local.properties` pointing to the SDK.

### Create your upload key and sign the release bundle

Keep the keystore and passwords outside the repository and back them up. If you lose the upload key, you must ask Google Play to reset it.

```bash
keytool -genkeypair -v \
  -keystore vrtiq-upload.jks \
  -alias vrtiq \
  -keyalg RSA -keysize 2048 -validity 10000
```

Set these variables in your shell or add them to `~/.gradle/gradle.properties` (the build reads either environment variables or Gradle properties):

```properties
VRTIQ_ANDROID_KEYSTORE=/absolute/path/to/vrtiq-upload.jks
VRTIQ_ANDROID_KEYSTORE_PASSWORD=your-store-password
VRTIQ_ANDROID_KEY_ALIAS=vrtiq
VRTIQ_ANDROID_KEY_PASSWORD=your-key-password
```

Then build and verify:

```bash
cd android
./gradlew bundleRelease
jarsigner -verify app/build/outputs/bundle/release/app-release.aab
```

Upload `app-release.aab`. The config for Play App Signing is handled by Google Play; the key above is your upload key. If you change bundle format needs, you can also upload an APK from `assembleRelease`, but Google Play requires an AAB for new apps.

Before every new release: bump `versionCode` (always increase by 1) and `versionName` in `android/app/build.gradle`, run `npm run build:render` (if web code changed), run `npm run build:native && npx cap sync android`, then rebuild and sign.

### Google Play Console walkthrough

1. **Developer account:** Sign up at <https://play.google.com/console>. The one-time fee is $25. Complete identity verification. Use a business/organization account if possible; personal accounts have extra testing rules.
2. **Create app:** All apps → **Create app**. App name `vrtIQ — Ski Lift Wait Times` (or `vrtIQ`), default language English (United States), **App**, **Free**. Accept the developer program policies and US export laws declaration.
3. **App content** (left menu → Policy → App content):
   - **Privacy policy:** `https://vrtiq.com/privacy.html`.
   - **App access:** Choose "All functionality is available without special access". The public app has no login. The `/admin` staff area is optional and not needed for review; add staff credentials only if a reviewer asks.
   - **Ads:** "No, my app does not contain ads."
   - **Content rating:** Complete the questionnaire. No violence, sexual content, gambling, or user-generated content. Choose the rating that fits your audience (sports/weather app; 4+ or 13+ depending on Play's current categories).
   - **Target audience:** Select the age group that matches your content rating; usually 13+ or 18+. The app is not for children under 13.
   - **Data safety:** Answer truthfully for your actual build. Here is what the app does:
     - No account, no name, email, contacts, payment info, health info, or photos.
     - Location is processed on the phone for lift geofences. Raw coordinates and raw pressure/altitude are **not sent** to the server. Check "No" for collection only if Play's definitions match on-device-only processing; otherwise declare approximate/precise location as used for app functionality and not shared.
     - The app sends a random app key that the server hashes and rotates daily; anonymous lift IDs, wait times, and chair motion summaries. These are used for app functionality and aggregate analytics, are not linked to an identity, and are not sold.
     - If you use ElevenLabs voices, the server sends only cue text and voice ID to ElevenLabs.
     - Review the Data safety help text and make your declarations match `landing/privacy.html`.
   - **Location permissions declaration:** Because the manifest requests `ACCESS_BACKGROUND_LOCATION`, Play Console requires a background location declaration. Explain: "vrtIQ uses background location only after the rider grants permission to detect lift-terminal areas while riding so waits are timed automatically without manual reports. Raw location stays on the device and is not uploaded." Record a short video showing the permission prompt and use on a device, and paste the link in the declaration. Also complete any foreground-service location declaration for `FOREGROUND_SERVICE_LOCATION` (it keeps lift checkpoints running). If not using background checking in this release, you can remove the background permission before building, but the native shell is built for it.
   - **Notifications:** The app asks for notification permission for pinned-lift alerts (it is used in `LiftBoard.jsx`); declare it for app functionality.
4. **Store listing** (left menu → Grow → Store presence → Main store listing):
   - Short description (max 80 characters): `Live ski lift waits, snow, and the best next lift before you drop in.` (73 characters)
   - Full description: use the landing copy: vrtIQ shows live lift waits, forecasts, snow, and the best next lift for skiers and snowboarders. Free, no account. Mention ElevenLabs realistic voice cues, Glance view, offline board, and that location stays on-device. Do not promise features that are not in the build.
   - App icon: upload `store-assets/play-icon-512.png` (512×512).
   - Feature graphic: upload `store-assets/play-feature-graphic-1024x500.png` (1024×500).
   - Phone screenshots: upload `store-assets/android/screenshot-1-board.png`, `screenshot-2-glance.png`, `screenshot-3-voice.png` (1080×1920).
   - Category: **Sports** (or Weather). Tags: skiing, snowboarding, weather. Contact email: `ajmcallister27@gmail.com`. Support page: `https://vrtiq.com/contact.html`. Website: `https://vrtiq.com`. Privacy policy: `https://vrtiq.com/privacy.html`.
5. **Testing and release:**
   - Upload the signed AAB to **Testing → Internal testing** first, add your own email, install from the Play link, and test on a real device.
   - Google Play requires new personal developer accounts to run a **closed test** with a required number of testers for 14 days before applying for production access (check the current count in Play Console; it has been 12 testers in recent years). Invite testers by email, collect feedback, and keep the build active for the full period.
   - When eligible, apply for production, create a release, add release notes, roll out (staged rollout is useful), and send for review. Review can take a few days; respond to any background-location questions with your declaration video and the privacy policy.
   - Google Play requires a privacy policy URL and working app access; keep `https://vrtiq.com/privacy.html` online.

---

## 4. iPhone: build, test, and publish to the App Store

### What was done here

- `npm run build:native` built the web assets with `https://vrtiq.onrender.com/api/v1`.
- `npx cap sync ios` copied the web assets and regenerated `ios/App/CapApp-SPM/Package.swift` with both Capacitor plugins (`@capacitor-community/background-geolocation` and `@capgo/capacitor-barometer`).
- `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` is a 1024×1024 RGB vrtIQ icon with no transparency. Splash images were generated with the vrtIQ logo.
- `ios/App/App/Info.plist` contains location and motion purpose strings, the `location` background mode, and `ITSAppUsesNonExemptEncryption = false` (HTTPS only).
- Verified by parsing the plist and checking project settings: bundle ID `com.vrtiq.app`, iOS deployment target 15.0, marketing version 1.0.0, build 1.
- **Not compiled here:** Xcode and the iOS SDK exist only on macOS. There is no simulator/device test yet.

### Build on a Mac with Xcode

1. Install **Xcode** from the Mac App Store, open it once, and install the iOS platform components. Install Node 24.22.1.
2. Build and sync:

```bash
npm ci
npm run build:native
npx cap sync ios
npx cap open ios
```

   `npx cap open ios` opens `ios/App/App.xcodeproj` in Xcode. Capacitor 8 uses Swift Package Manager (`ios/App/CapApp-SPM/Package.swift`), so Xcode fetches the packages; no CocoaPods step is needed.
3. In Xcode, select the **App** project → **Signing & Capabilities**:
   - Set **Team** to your Apple Developer team.
   - Confirm **Bundle Identifier** `com.vrtiq.app`.
   - Keep the deployment target and capabilities as configured. `UIBackgroundModes = location` is already in `Info.plist`.
4. Test on an iPhone simulator first (choose an iPhone 16/17 Pro simulator, press Run). For real behavior, connect a physical iPhone, choose it as the run target, and trust the developer certificate on the phone:
   - allow location "While Using" and test "Always" for background checks;
   - test the live board, Glance view, Voice cues with ElevenLabs (after section 1), and offline mode;
   - check that chair-motion detection works (barometer plugin needs a real device).
5. Increase **Build** (`CFBundleVersion`) for each App Store Connect upload. `MARKETING_VERSION` is 1.0.0.

### Archive and upload

1. In Xcode choose a generic iOS device or **Any iOS Device (arm64)** as the destination.
2. **Product → Archive**. When the Organizer opens, click **Distribute App → App Store Connect → Upload**, then follow the prompts (automatic signing is easiest). Xcode uploads the build to App Store Connect.
3. Wait for processing in App Store Connect → TestFlight. Add yourself as an internal tester, install through TestFlight, and run the same checks as above. Keep `ITSAppUsesNonExemptEncryption = false` as set; the app uses standard HTTPS only.
4. For automatic command-line builds, use `xcodebuild` with your team and signing settings, then upload with Xcode Organizer or Transporter. Manual Organizer upload avoids signing misconfiguration for a first release.

### App Store Connect walkthrough

1. **Apple Developer Program:** Join at <https://developer.apple.com/programs/> (US$99 per year). Complete agreements, tax, and banking in App Store Connect.
2. **Create the app record** in App Store Connect → Apps → **+** → New App:
   - Platform iOS, name `vrtIQ` (if taken, use `vrtIQ — Lift Wait Times`), primary language English (U.S.), bundle ID `com.vrtiq.app`, SKU `vrtiq-ios-001`.
3. **App information:**
   - Privacy policy URL: `https://vrtiq.com/privacy.html`
   - Category: Sports (secondary: Weather or Travel)
   - Age rating: complete the questionnaire (no objectionable content; likely 4+).
   - App icon: 1024×1024 is already in the build; you can also keep `store-assets/app-icon-1024.png` for reference.
4. **App Privacy (nutrition label):** Answer for the real data flows:
   - Location and raw sensor data are processed on-device and not collected by the developer. Do not select Location as collected unless you add server-side location storage later.
   - The app sends anonymous wait reports and a randomly generated app key that the server turns into a daily rotating hash. If you report these, use **Usage Data → Product Interaction** and/or **Identifiers → Device ID** as "linked to the user: No", purpose "App Functionality" and "Analytics", and **not used for tracking**. Match the answers to `landing/privacy.html` and Apple's current definitions; the policy lists every field sent.
   - No advertising, no data sold, no tracking across apps. Do not select "Used to Track You".
5. **Screenshots:** Upload `store-assets/ios/screenshot-1-board.png`, `screenshot-2-glance.png`, and `screenshot-3-voice.png` (1320×2868, 6.9-inch display). If App Store Connect requests another display size, capture the same three screens from the Xcode simulator and upload those.
6. **Version information:**
   - Subtitle suggestion: `Skip the lift line`
   - Promotional text: `Live lift waits, snow, and the best next lift before you drop in. Free, no account.`
   - Description: use the landing copy. Mention live waits, forecasts, snow, Glance view, realistic ElevenLabs voice cues, and offline board. Keep it accurate to the build.
   - Keywords: `ski, lift, wait time, snow, snowboard, resort, line, forecast`
   - Support URL: `https://vrtiq.com/contact.html`; support email: `ajmcallister27@gmail.com`.
7. **Build and TestFlight:** Select the processed build. For the first build, answer export compliance (already marked exempt for standard HTTPS) and add internal testers in TestFlight.
8. **App Review notes:** Add a short note: "vrtIQ uses background location only after permission to keep low-power lift-terminal checks while riding so wait times are timed without manual reports. Raw location never leaves the phone. No login is needed to use the app." This helps the reviewer understand the location background mode. Also note where the app is used (ski resorts) and that wait data may show "No open lifts" when lifts are closed.
9. **Submit for review.** Review usually takes a day or more. If rejected for background location or data disclosures, reply in Resolution Center with the clarification and updated build if needed.

### iPhone release checklist

- [ ] Apple Developer Program active and agreements signed.
- [ ] App record exists with bundle `com.vrtiq.app`.
- [ ] Build uploaded from Xcode Organizer and processed without warnings.
- [ ] TestFlight internal test passed on a real iPhone (location, voice, offline).
- [ ] Privacy policy URL live at `https://vrtiq.com/privacy.html`.
- [ ] App Privacy answers match the policy.
- [ ] Screenshots and description uploaded.
- [ ] Export compliance answered.
- [ ] Review notes explain background location.

---

## 5. Files and URLs to keep handy

| Item | Path / URL |
| --- | --- |
| Landing page source | `landing/index.html`, `landing/styles.css`, `landing/app.js` |
| Landing images and app screenshots | `landing/assets/` |
| Privacy policy | `landing/privacy.html` → `https://vrtiq.com/privacy.html` |
| Old service worker cleanup | `landing/sw.js`, `landing/registerSW.js` |
| App build for Render | `backend/dist/` (generate with `npm run build:render`) |
| Render API base for native builds | `https://vrtiq.onrender.com/api/v1` |
| ElevenLabs server proxy | `backend/server/lib/voice.js`, routes `/api/v1/voice/config` and `/api/v1/voice/speak` |
| Android debug APK | `android/app/build/outputs/apk/debug/app-debug.apk` |
| Android release AAB | `android/app/build/outputs/bundle/release/app-release.aab` |
| iOS Xcode project | `ios/App/App.xcodeproj` |
| Store graphics | `store-assets/play-icon-512.png`, `store-assets/play-feature-graphic-1024x500.png`, `store-assets/app-icon-1024.png` |
| Play screenshots | `store-assets/android/screenshot-1-board.png`, `screenshot-2-glance.png`, `screenshot-3-voice.png` |
| App Store screenshots | `store-assets/ios/screenshot-1-board.png`, `screenshot-2-glance.png`, `screenshot-3-voice.png` |

## 6. Known limits and remaining checks

- **ElevenLabs live audio:** the integration and fallback are tested with mocks. Real audio quality and latency need one test after you add `ELEVENLABS_API_KEY` in Render.
- **Contact form email forwarding:** each message is saved for the super admin right away. Email forwarding to `ajmcallister27@gmail.com` turns on after you add `RESEND_API_KEY` in Render (see `TODO.md` section 1).
- **`app.vrtiq.com` DNS:** code and Render static app are ready; the custom domain and `CNAME` record must be added by you (section 2). Until then use `https://vrtiq.onrender.com/`.
- **Android:** debug APK and unsigned release AAB compile and pass static checks. They were not installed or run on an emulator/device in this Linux workspace.
- **iPhone:** project syncs and checks pass, but Xcode cannot run on Linux. Build, TestFlight, and review require a Mac and Apple account.
- **Store policies:** Google Play and Apple change forms and rules from time to time. Follow the current prompts in each console and make the privacy answers match `landing/privacy.html` and the real build.

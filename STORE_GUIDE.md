# vrtIQ Release Guide: `/app`, Offline Voice, Battery-Aware Tracking, Android, and iPhone

This guide covers the steps that need your accounts or a Mac. Everything that could be prepared in this workspace is already done and listed in the status table. Your personal checklist of the steps still to do is in `TODO.md`.

Sections 4 (Android) and 5 (iPhone) are written for a first-time app publisher. They give the exact installs, buttons, field values, answers, commands, and error fixes. Store forms change from time to time; the store facts in this guide were checked on 19 December 2026.

## Status at a glance

| Item | Status | Where / what is left |
| --- | --- | --- |
| Landing page on `https://vrtiq.com` | Ready | Static files in `landing/`. Push to `master` deploys them with GitHub Pages. |
| App on `https://vrtiq.com/app/` | Ready | `npm run build:landing` builds the React app with base `/app/` and API base `https://vrtiq.onrender.com/api/v1`. The GitHub Pages workflow runs it automatically and publishes `landing/app/` with the landing page. Old links redirect to `/app/...`. No DNS changes needed. |
| Realistic voice | Ready, no key needed | Built-in **Heart** and **Michael** Kokoro neural voices (`af_heart`, `am_michael`) run in a Web Worker with ONNX Runtime WASM from bundled files in `public/voice/` (~89 MB quantized model). Free, unlimited, private, and offline after first load. Voice cues and notifications start off. Device voices stay as fallback. |
| Background lift timing and battery | Code ready; test on phones | Native shells use the patched background-geolocation plugin: slow balanced checks outside resorts, 10 s / 20 m accurate checks near terminals, automatic pause when stationary on iOS, and paused/slowed polling in the app when hidden or in battery saver. Render and GitHub Pages hosts need no new keys. |
| Android app | Debug APK and unsigned release AAB previously built | Rebuild after these changes (commands in 4.2–4.4; on Windows use the PowerShell blocks). A store upload needs your signing key. Device testing and Play Console steps remain. The app targets Android 16 (API 36), the level Google Play requires for new apps since 31 August 2026. |
| iPhone app | Xcode project synced, set to iPhone only, and checked here | Cannot compile on Linux. Build and archive on a Mac with Xcode 26 or later, then test background timing on a real iPhone. Apple requires Xcode 26 or later with the iOS 26 SDK for uploads since 28 April 2026 (Xcode 27 / iOS 27 SDK from April 2027). Deployment target is iOS 15.0, which meets Apple's current minimum. |
| Store graphics and screenshots | Ready | `store-assets/` has the Play icon (512×512), feature graphic (1024×500), six Android screenshots (1080×1920), six iPhone screenshots (1206×2622, the required iPhone Dynamic Island medium-display size), and the App Store icon (1024×1024). Screenshots show the current app with a visible sample-data label. The project is set to iPhone only, so no iPad screenshots are needed. |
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

- **Adaptive watcher:** outside a resort the app asks for balanced accuracy, a 60 s interval, a 50 m displacement, and automatic pause when stationary on iOS. Once a sample is inside or near a resort perimeter, the engine asks for the accurate watcher (high accuracy, a 10 s interval, and a 20 m displacement) for lift-terminal timing. Only the position stream restarts on an accuracy change; the geofence engine keeps its resort, lift timer, and wait estimate. Low-accuracy fixes (over 200 m) can request accurate fixes but do not choose or end a resort. A 30 s grace period of reliable fixes outside the current perimeter is needed before switching resorts (nearest lift zones) or restoring the low-power settings, and overlapping queue areas pick the nearest open lift.
- **Plugin patch:** `patches/@capacitor-community+background-geolocation+1.3.2.patch` replaces the plugin's hardcoded 1 s high-accuracy request with these options on Android (`LocationRequest.Builder`) and iOS (`kCLLocationAccuracyHundredMeters` / `kCLLocationAccuracyNearestTenMeters`, `pausesLocationUpdatesAutomatically`, `activityType = .fitness`). It also adds the native methods that check and request "Allow all the time" / "Always" permission. `npm ci` runs `postinstall` → `patch-package`, so rebuild the native apps to pick it up.
- **Battery saver in the app:** board refresh slows from 20 s to 60 s, At a glance slows from 30 s to 60 s, anonymous presence updates slow outside a ride, background voice cues pause, the automatic neural voice download is skipped, and queued observations stay on the phone until battery is back or you refresh in the app. All polling skips ticks while the page is hidden, and resumes when it becomes visible. The service worker precaches only the public shell and fonts; the voice worker and admin bundle load on demand, and the backend builds board data with parallel queries and gzip for larger JSON replies.
- **Browser PWA:** mobile browsers pause page location updates when the page is hidden, so the web app cannot guarantee true background timing. While it is open it uses coarse location outside resorts and GPS inside them. Use the debug native build for the full background experience.

### Test on a phone

1. Rebuild and sync (after `npm ci`, which installs the patch):

   ```bash
   npm run build:native
   npx cap sync
   ```

2. Install the debug Android APK (section 4.2) or run the iOS build on an iPhone (section 5.3).
3. Grant location **Always** (background), start lift timing, then lock the screen or switch apps for 10–15 minutes while moving between areas. Confirm wait reports sync or queue as expected and no raw coordinates leave the phone.
4. Check Android's foreground-service notification (**vrtIQ lift timing — Timing lift waits in the background. Tap to open.**) and iOS's location indicator stay visible while tracking is active.
5. Watch battery use over a normal session and confirm battery saver under 20% pauses background voice cues and slows refresh.

---

## 4. Android: build, test, and publish to Google Play

This section assumes you have never published an app. Do the steps in order. Steps 4.1–4.4 run on Windows, macOS, or Linux. Google Play Console uses a web browser.

**Facts about this app you will need in the consoles:**

| Item | Value |
| --- | --- |
| Android package name | `com.vrtiq.app` (must match in Play Console and in the app bundle) |
| App name on Google Play | `vrtIQ — Lift Wait Times` |
| Version in the project | `versionCode 1`, `versionName "1.0.0"` in `android/app/build.gradle` |
| Cost to publish | One-time US$25 Google Play Console registration fee |
| Target Android API | 36 (Android 16), required by Google Play for new apps and updates since 31 August 2026 |
| Minimum Android version | Android 7.0 (API 24) |
| Price | Free, no ads, no in-app purchases, no public login |

### 4.1 Install the tools you need once

1. **Android Studio** (the official Android app builder; it includes the Android SDK Manager):
   - Download it from <https://developer.android.com/studio>. Run the installer for your operating system and accept the default options. On Windows, allow the installer to install the Android Virtual Device (emulator) only if you want to use an emulator; it is not required if you have a real phone.
   - Open Android Studio. The first-run Setup Wizard asks you to install the Android SDK. Accept the standard setup and wait for it to finish.
   - Open **More Actions → SDK Manager** on the Welcome screen (inside a project: **Tools → SDK Manager**).
     - On the **SDK Platforms** tab, tick **Android 16.0 ("Baklava")** (API Level 36). The display name can vary slightly; the API Level must be **36**.
     - On the **SDK Tools** tab, tick **Android SDK Build-Tools 36.0.0** (or the newest 36.x shown), **Android SDK Platform-Tools**, and **Android SDK Command-line Tools (latest)**. On Windows, also tick **Google USB Driver** if you will connect a phone by USB. Click **Apply** and accept any license prompts.
     - The default SDK folder is `C:\Users\YOURNAME\AppData\Local\Android\Sdk` on Windows and `/Users/YOURNAME/Library/Android/sdk` on macOS. Write down your path if you change it.
2. **Node.js 24** (the JavaScript runtime this project needs; `package.json` requires Node `>=24.0.0 <25.0.0`):
   - Download the **v24.x LTS** installer from <https://nodejs.org/en/download>. Node 24.22.1 is known to work. Run the installer with the default options (keep "Add to PATH" ticked).
   - Close and reopen your terminal (PowerShell on Windows, Terminal on macOS/Linux). Run `node -v`; it must print `v24.` followed by a version (for example `v24.22.1`).
3. **JDK 21 (Java 21) is downloaded inside Android Studio. Do not install Java yourself:**
   - Android Studio includes its own copy of Java. This project's Gradle 8.14.3 needs Java 21. The newest Android Studio includes Java 25, which Gradle 8.14.3 cannot run on.
   - In Android Studio, open **Settings → Build, Execution, Deployment → Build Tools → Gradle**. Open the **Gradle JDK** list and click **Download JDK**. Choose **Version: 21** and **Vendor: Eclipse Temurin**, keep the default **Location**, and click **Download**.
   - On Windows the default folder is `C:\Users\YOURNAME\.jdks`; each downloaded JDK is a folder inside it with a name such as `temurin-21.0.10` (the folder contains `bin`, `lib`, and `conf`). On macOS/Linux, write down the Location shown in the dialog.
   - There is no Java on your PATH, and you do not need it: the Windows commands below call the downloaded Java 21 directly with `$jdk` (see the Windows command note). If you cannot see **Gradle JDK** until a project is open, open the `android` folder as in 4.2, then download and pick Java 21.
4. **A real Android phone** with a USB data cable, Android 7.0 or newer. An emulator can run the app, but background location and the barometer feel are best tested on a real phone.
5. **Turn on Developer options and USB debugging on the phone** (needed to install the test app with `adb`):
   - Open **Settings → About phone**. Tap **Build number** seven times. Enter your PIN, pattern, or password when asked. (On Samsung phones the path is **Settings → About phone → Software information → Build number**.)
   - Go to **Settings → System → Developer options** (Samsung: **Settings → Developer options**; if you cannot find it, search "Developer options" in Settings). Turn **USB debugging** on.
   - Connect the phone to the computer with the USB cable. Unlock the phone. In the **Allow USB debugging?** dialog, tick **Always allow from this computer** and tap **Allow**. If a USB-mode notification appears on the phone, choose **File transfer** (not "Charging only").
6. **Check the tools.** Open a new terminal from the project folder. Run:

   ```bash
   node -v
   npm ci
   ```

   `node -v` must show v24.x. `npm ci` installs the exact project packages and applies the background-location patch; run it once here and again whenever you pull new code. In Windows PowerShell, use `npm.cmd ci` (see the Windows command note).

**Windows command note:** All `./gradlew` commands below have a Windows form, `.\gradlew.bat`. Use **PowerShell** on Windows. Do not use Git Bash for the commands in this section: `./gradlew` does not work there, and `~` is not your Windows folder in Git Bash. To open PowerShell in a folder: open the folder in File Explorer, right-click in an empty space, and click **Open in Terminal** (or **Open PowerShell window here** on older Windows). You can also press the Windows key, type `PowerShell`, click **Windows PowerShell**, and run `cd` followed by your project folder path.

The Windows commands call Java 21 directly from `.jdks`, so you never need Java on PATH. In PowerShell, paste these lines to set `$jdk` to the Java 21 you downloaded in 4.1:

```powershell
$jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
if (-not $jdks) { throw "JDK 21 not found in $HOME\.jdks. In Android Studio: Settings > Build, Execution, Deployment > Build Tools > Gradle > Gradle JDK > Download JDK, choose version 21, and click Download." }
$jdk = ($jdks | Select-Object -First 1).FullName
$env:JAVA_HOME = $jdk
& "$jdk\bin\java.exe" -version
```

The last line must show `21.`. If you saved the JDK in another folder, set `$jdk` to the **Location** shown in the Download JDK dialog (the default is `C:\Users\YOURNAME\.jdks\FOLDER-NAME`) and run `$env:JAVA_HOME = $jdk` instead. `$jdk` and `JAVA_HOME` last only for the current PowerShell window; paste the first four lines again in a new window. `gradlew.bat` uses `JAVA_HOME`, and `keytool` and `jarsigner` are called from `$jdk\bin`.

The Windows command blocks in this guide use `npm.cmd` and `npx.cmd`. These work in stock Windows PowerShell even when the execution policy blocks `npm.ps1` and `npx.ps1` (the error says running scripts is disabled). Do not use `npm` or `npx` without `.cmd` if you see that error.

The `adb` tool lives in the SDK's `platform-tools` folder: `C:\Users\YOURNAME\AppData\Local\Android\Sdk\platform-tools\adb.exe` on Windows (`$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe` in PowerShell), `/Users/YOURNAME/Library/Android/sdk/platform-tools/adb` on macOS, and `~/Android/Sdk/platform-tools/adb` on Linux.

### 4.2 Build the test app and install it on your phone

1. From the project folder, build the web files for the native app and copy them into the Android project:

   ```bash
   npm ci
   npm run build:native
   npx cap sync android
   ```

   In Windows PowerShell, run `npm.cmd ci`, `npm.cmd run build:native`, and `npx.cmd cap sync android` (or paste the PowerShell block in step 3, which includes them). `npm run build:native` builds the app with API address `https://vrtiq.onrender.com/api/v1`. `npx cap sync android` copies the web files and native plugins into `android/`.

2. Tell Android Studio where your Android SDK is (this creates `android/local.properties`, which is ignored by git):
   - In Android Studio, click **Open**, select the **`android`** folder inside the project folder (not the repository root), and click **Open**.
   - Wait for the "Gradle sync" bar at the bottom to finish. If a message offers to install missing SDK components (Platform 36 or Build-Tools 36.0.0), click the link to install them. If sync fails with a Java version error, set **Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK** to the downloaded JDK 21 (`temurin-21...`) and click **Sync** again.
   - If you prefer not to open Android Studio, create a file named `android/local.properties` with one line:
     - Windows: `sdk.dir=C:/Users/YOURNAME/AppData/Local/Android/Sdk` (use forward slashes)
     - macOS: `sdk.dir=/Users/YOURNAME/Library/Android/sdk`
     - Linux: `sdk.dir=/home/YOURNAME/Android/Sdk`

3. Build the debug APK (the installable test app). **Windows PowerShell:** from the project folder, paste all of these lines:

   ```powershell
   npm.cmd ci
   npm.cmd run build:native
   npx.cmd cap sync android
   $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
   if (-not $jdks) { throw "JDK 21 not found. Complete step 3 in 4.1 first." }
   $jdk = ($jdks | Select-Object -First 1).FullName
   $env:JAVA_HOME = $jdk
   cd android
   .\gradlew.bat assembleDebug
   ```

   On macOS or Linux: set `JAVA_HOME` to your downloaded JDK 21, run `cd android`, then `./gradlew assembleDebug`.

   If PowerShell says `.\gradlew.bat` is not recognized, but you see the command prompt `PS C:\...\project\android>`, open the **`android`** folder in File Explorer instead (right-click it and click **Open in Terminal**), then paste the `$jdks`, `if`, `$jdk`, and `$env:JAVA_HOME` lines above and run `.\gradlew.bat assembleDebug`.

   The first run downloads Gradle 8.14.3 and the Android build libraries, so it can take 5–15 minutes and needs internet. A successful build ends with `BUILD SUCCESSFUL` and writes `android/app/build/outputs/apk/debug/app-debug.apk`.

4. Install the APK on your phone. If you are still in the `android` folder, go back to the project folder (`cd ..`). **Windows PowerShell:**

   ```powershell
   $adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
   & $adb devices
   & $adb install -r android/app/build/outputs/apk/debug/app-debug.apk
   ```

   If `$adb` is not found, the SDK is not in the default folder; use the `platform-tools\adb.exe` path inside your SDK folder. On macOS: `~/Library/Android/sdk/platform-tools/adb devices`, then `~/Library/Android/sdk/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk`. On Linux: `~/Android/Sdk/platform-tools/adb devices`, then `~/Android/Sdk/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk`. If `adb` is on PATH, plain `adb devices` and `adb install -r ...` also work.

   `adb devices` must list your phone with the word `device` at the end. If it says `unauthorized`, unlock the phone and accept the USB debugging prompt. If the list is empty, see the troubleshooting table in 4.12. `adb install` ends with `Success`.

   You can also skip `adb`: with the phone connected, select your phone in Android Studio's device menu and click the green **Run** button. Android Studio builds and installs the debug app.

5. Open **vrtIQ** on the phone and run this test list:
   - First screen: **"Let vrtIQ time lift waits for you."** with the **"Allow location all the time"** panel. Tap **Continue without location** first to confirm the board loads (it needs internet on the first load).
   - On At a glance, tap **Lift times & controls** and check the live board, snow cards, open/hold/closed cards, the mode picker on At a glance, and the **Resorts** comparison.
   - **Location and background timing:** on a fresh install (or after clearing app storage), open the app and tap **Turn on location all the time** on the first screen. When Android asks for location, tap **While using the app**. Android 11 and newer then sends you to the vrtIQ **App info** screen: tap **Permissions → Location → Allow all the time** (the words can be "All the time" or "Always" on some phones) and tap Back to return to vrtIQ. If the screen does not open by itself, open **Lift times → Settings → Location settings** and tap **Allow all the time** there (or open phone **Settings → Apps → vrtIQ → Permissions → Location → Allow all the time**). When it works, the Settings card says **"Background location is on. vrtIQ can time lifts while the app is closed."**
   - **Notifications:** on Android 13 and newer, open phone **Settings → Apps → vrtIQ → Notifications** and allow notifications if they are off. This lets you see the **"vrtIQ lift timing"** notification and lift alerts. Also tap **Turn alerts on** on At a glance to allow notifications from the app.
   - **Background timing:** turn location timing on, then press the Home button or lock the screen. Open the notification shade: the ongoing notification **"vrtIQ lift timing — Timing lift waits in the background. Tap to open."** must stay there, and the location indicator stays in the status bar. (At home, outside a resort, the app checks location slowly every 60 s; near a lift terminal it switches to every 10 s.)
   - **Voice cues:** open **Lift times → Settings → Voice cues → Voice settings**. Pick **Heart** (default) or **Michael**, tap **Test voice**, then turn on voice cues. The model loads in the app (about 89 MB); after it is ready, turn on airplane mode and tap **Test voice** again. It must speak offline.
   - **Offline board:** with airplane mode on, reopen the app. At a glance shows **Offline · saved** with the saved board.
   - **Battery saver and pinned lifts:** pin a lift with the star on a lift card; test a pinned lift alert. Turn battery saver on (under 20%) and confirm refresh slows and voice cues pause.

### 4.3 Create your upload key (once per app)

Google Play needs every uploaded app bundle to be signed with a key that only you hold. This is your **upload key**. It is a password-protected file called a keystore (`.jks`). Google Play App Signing separately keeps the app signing key that Google uses to sign the app for users. If you lose the upload key, you must ask Google Play to reset it; keep two backups.

1. Create the keystore outside the project folder. In Windows PowerShell (paste all lines; it finds the JDK 21 you downloaded in 4.1 and calls `keytool` from it):

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\keys" | Out-Null
   $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
   if (-not $jdks) { throw "JDK 21 not found. Complete step 3 in 4.1 first." }
   $jdk = ($jdks | Select-Object -First 1).FullName
   & "$jdk\bin\keytool.exe" -genkeypair -v -keystore "$HOME\keys\vrtiq-upload.jks" -alias vrtiq -keyalg RSA -keysize 2048 -validity 10000
   ```

   On macOS or Linux: run `mkdir -p ~/keys`, then use `keytool` from your downloaded JDK 21 (for example `"$JAVA_HOME/bin/keytool" -genkeypair -v -keystore ~/keys/vrtiq-upload.jks -alias vrtiq -keyalg RSA -keysize 2048 -validity 10000`).

2. Answer the prompts:
   - **Enter the keystore password:** type a strong password you will keep. Nothing appears on screen while you type. Press Enter.
   - **Re-enter new password:** type it again, press Enter.
   - **What is your first and last name?** Type your name. For organizational unit, organization, city, and state/province, type your details or press Enter to accept `Unknown`. For the two-letter country code, type your code (for example `US`). Type `yes` when it asks **Is this correct?**
   - **Enter key password for &lt;vrtiq&gt;:** press **Enter** to use the same password as the keystore. This makes `VRTIQ_ANDROID_KEY_PASSWORD` the same value as `VRTIQ_ANDROID_KEYSTORE_PASSWORD`.
   - `keytool` prints a SHA-256 fingerprint and writes the file. Do not send the file or passwords to anyone or add them to git.
3. Store the file in two safe places (for example, a password manager for the passwords and an offline USB drive or encrypted backup for `vrtiq-upload.jks`). You need this same keystore for every update to vrtIQ.

### 4.4 Build the signed release bundle (`.aab`) for Google Play

The project reads four signing values from environment variables or from `~/.gradle/gradle.properties`. If they are missing, Gradle still builds a bundle, but it is **unsigned** and Google Play will reject it.

1. Create or edit `~/.gradle/gradle.properties` (Windows: `C:\Users\YOURNAME\.gradle\gradle.properties`; macOS/Linux: `~/.gradle/gradle.properties`). Do **not** put this file in the project folder. In Windows PowerShell, run `notepad "$HOME\.gradle\gradle.properties"` (create the `.gradle` folder first if needed: `New-Item -ItemType Directory -Force "$HOME\.gradle"`). On macOS, run `mkdir -p ~/.gradle && open -e ~/.gradle/gradle.properties`. Paste these four lines, replacing the path and passwords with your values:

   ```properties
   VRTIQ_ANDROID_KEYSTORE=C:/Users/YOURNAME/keys/vrtiq-upload.jks
   VRTIQ_ANDROID_KEYSTORE_PASSWORD=your-keystore-password
   VRTIQ_ANDROID_KEY_ALIAS=vrtiq
   VRTIQ_ANDROID_KEY_PASSWORD=your-key-password
   ```

   On macOS or Linux the first line is `VRTIQ_ANDROID_KEYSTORE=/Users/YOURNAME/keys/vrtiq-upload.jks` (or `/home/YOURNAME/keys/vrtiq-upload.jks`). Use forward slashes in the path on Windows too. Do not add quotes. Save the file.

2. Check the version in `android/app/build.gradle`: `versionCode 1` and `versionName "1.0.0"` are correct for the first release. Every upload to Google Play must use a **new** `versionCode` (higher than every code you have uploaded before). If you upload an app bundle to testing, then fix the app and upload a new bundle to any track, change `versionCode 1` to `versionCode 2` first and rebuild. `versionName` is the version users see; change it when you want (for example `"1.0.1"`).

3. Build and sign the bundle. **Windows PowerShell:** from the project folder, paste all of these lines and wait for each to finish:

   ```powershell
   npm.cmd run build:native
   npx.cmd cap sync android
   $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
   if (-not $jdks) { throw "JDK 21 not found. Complete step 3 in 4.1 first." }
   $jdk = ($jdks | Select-Object -First 1).FullName
   $env:JAVA_HOME = $jdk
   cd android
   .\gradlew.bat bundleRelease
   ```

   On macOS or Linux: run `npm run build:native`, `npx cap sync android`, `cd android`, then `./gradlew bundleRelease` with `JAVA_HOME` set to your downloaded JDK 21.

   The output is `android/app/build/outputs/bundle/release/app-release.aab`.

4. Check that the bundle is signed. **Windows PowerShell** (from the `android` folder):

   ```powershell
   $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
   if (-not $jdks) { throw "JDK 21 not found. Complete step 3 in 4.1 first." }
   $jdk = ($jdks | Select-Object -First 1).FullName
   $env:JAVA_HOME = $jdk
   & "$jdk\bin\jarsigner.exe" -verify app/build/outputs/bundle/release/app-release.aab
   ```

   On macOS or Linux: `"$JAVA_HOME/bin/jarsigner" -verify app/build/outputs/bundle/release/app-release.aab`.

   It must print **`jar verified.`** If it says the jar is unsigned, or Gradle wrote `app-release-unsigned.aab`, the four values in `~/.gradle/gradle.properties` are missing, misspelled, or the keystore path is wrong. Fix them and run `.\gradlew.bat bundleRelease` or `./gradlew bundleRelease` again. Google Play rejects unsigned bundles and debug-signed APKs.

### 4.5 Create your Google Play Console account (once)

1. Go to <https://play.google.com/console> and sign in with the Google Account you want to own the app. Use an account you check often and turn on 2-Step Verification. The contact email you enter later is shown publicly on Google Play.
2. Click **Get started** and choose the account type:
   - **Personal** (simplest for one person): use your legal name and address. New personal accounts created after 13 November 2023 must run a closed test with at least 12 testers for 14 days before they can publish to production (section 4.10). Your legal name can be shown as the developer on Google Play. If you will publish as a registered business, choose Organization instead.
   - **Organization**: use your registered legal entity, its address, and a D-U-N-S number (free from Dun & Bradstreet; it can take several days to get). Organization accounts do not need the 12-tester closed test.
3. Pay the one-time **US$25** registration fee with a credit or debit card. Complete Google's identity verification form (legal name, address, phone, and possibly a government ID). Wait for the verification email. Google Play will not publish the app until verification is complete.
4. Accept the **Developer Program Policies** and any other agreement shown.

### 4.6 Create the app in Google Play Console

1. Sign in at <https://play.google.com/console> and click **Create app** (or **All apps → Create app**).
2. Fill the form with these exact values:
   - **App name:** `vrtIQ — Lift Wait Times` (23 characters; do not add "best", "#1", or "free").
   - **Package name** (if the form asks for it): `com.vrtiq.app`. This must match the app bundle exactly and cannot be changed later. If `com.vrtiq.app` is already taken by another account, stop: do not choose a different package name here, because your app bundle will not match. The app ID in the project must be changed first.
   - **Default language:** English (United States).
   - **App or game:** App.
   - **Free or paid:** Free. (A free app cannot later be changed to paid.)
   - **Contact email:** `ajmcallister27@gmail.com`.
   - **Declarations:** tick the boxes for **Developer Program Policies** and **US export laws**. If the **Play App Signing Terms of Service** appears, accept it.
3. Click **Create app**. The app Dashboard opens with a "Set up your app" checklist. Many release buttons stay disabled until the App content and store listing steps below are complete.

### 4.7 Fill **App content** (policy answers)

Open the app in Play Console. In the left menu, go to **Monitor and improve → App content** (on some accounts this is **Policy and programmes → App content**; the Dashboard checklist also has an **App content** link). Each section has a **Start** or **Manage** button. Open each one, answer as follows, and click **Save**.

**If a permission declaration is not shown yet:** Google Play sometimes shows **Location permissions** and **Foreground service permissions** only after a bundle with those permissions is attached to a release. Complete the other sections now, upload the bundle to Internal testing in 4.9, then reopen **App content** and finish the permission declarations using the answers below before you set up Closed testing or Production.

1. **Privacy policy:** paste `https://vrtiq.com/privacy.html`. Open that URL in a browser first to confirm it loads without a login.
2. **App access:** choose **All functionality in this app is available without special access.** The public app has no login. The staff admin page (`/app/admin`) is a separate tool that reviewers do not need. If Google later asks about it, add a temporary staff account and put the login here.
3. **Ads:** choose **No, my app does not contain ads.**
4. **Content ratings:** click **Start**, enter `ajmcallister27@gmail.com`, and choose the category **Utility, productivity, communication, or other** (if your form uses a different list, pick the closest non-game category). Answer **No** to every content question: violence, scary content, sexual content, nudity, profanity, alcohol/tobacco/drugs, gambling, simulated gambling, user-generated content, social features, and sharing your location with other users. The expected result is a rating for everyone (ESRB "Everyone", PEGI 3, or similar). Click **Save** and then **Submit**.
5. **Target audience and content:** tick **13–17** and **18 and over** as the target age groups. Do **not** tick any age under 13; ticking under 13 puts the app under Google's Families policy and adds extra requirements. If asked whether the app is designed for children, answer **No**. This matches the privacy policy, which says vrtIQ is not directed to children under 13. Save.
6. **Data safety:** click **Start** and answer with these values. They match the current build and `https://vrtiq.com/privacy.html`.
   - **Does your app collect or share any of the required user data types?** **Yes**.
   - **Is all of the user data collected by your app encrypted in transit?** **Yes** (the app uses HTTPS).
   - **Do you provide a way for users to request that their data is deleted?** **No**. The public app has no account and stores no identifier that can link data to a person. (Change this answer if you later add accounts or a deletion process.)
   - **Data types:** open **App activity** and tick **Other actions**. Then open **Device or other IDs** and tick **Device or other IDs**. Do not tick any other data type, including **Location**.
     - **App activity → Other actions:** the app sends anonymous wait reports (lift ID, time, wait seconds, source, and offline flag), chair motion summaries (moving or stopped, source, and duration), and app state (resort ID, lift ID, and browsing/waiting/riding mode). Set **Collected: Yes**, **Shared: No**, **Processed ephemerally: No**, **Required** (the app sends these automatically for live waits and has no setting to turn them off), and purposes **App functionality** and **Analytics**.
     - **Device or other IDs:** the phone creates a random app key. The server stores only a daily rotating hash of it and never the raw key. Set **Collected: Yes**, **Shared: No**, **Processed ephemerally: No**, **Required**, and purposes **App functionality** and **Analytics**.
   - **Do not select Location:** raw GPS coordinates, barometer readings, and altitude stay on the phone and are never sent to the server. Location is processed on the device only.
   - Do not select Contacts, Personal info, Financial info, Health and fitness, Messages, Photos and videos, Audio files, Files and docs, Calendar, App interactions, In-app search history, Installed apps, Web browsing, Crash logs, Diagnostics, or Other app performance data. The app has no accounts, no ads, and no third-party analytics or crash-reporting SDK.
   - Review the summary, click **Save**, then **Submit**.
7. **Advertising ID:** if this section is shown, answer **No, my app does not use an advertising ID**.
8. **Sensitive app permissions → Location permissions:** this app declares `ACCESS_BACKGROUND_LOCATION` and `ACCESS_FINE_LOCATION` in `android/app/src/main/AndroidManifest.xml`, so Google Play requires declarations and a video.
   - **Background location declaration:** in App content, click **Start** in **Sensitive app permissions**, then **Location permissions**. Select the background location option (**Yes**, the app accesses location in the background). Choose the one feature/use case closest to "automatic lift wait timing" (for example **Geofencing** or **App functionality**, or type it if the form allows). Paste this description:

     > vrtIQ is a ski lift wait-time app. Riders turn on automatic timing from Location settings. With background location permission, the app detects when the phone enters and leaves a ski lift terminal area so it can start and stop the wait timer automatically while the phone is in a pocket, the screen is locked, or the app is closed. Low-power checks run about every 60 seconds outside ski areas and switch to 10-second checks near lift terminals. Raw GPS coordinates are processed on the phone, never uploaded, and never stored on our servers. No ads or analytics use location.

   - **Video for the location declarations:** record a new video on an Android phone with the debug or Play test build. Google recommends 30 seconds or shorter and a YouTube link. The video must show the in-app disclosure, the Android permission prompts, and the location feature working in the background. Use this script:
     1. First, clear the app's storage (phone **Settings → Apps → vrtIQ → Storage & cache → Clear storage**) so the first-run disclosure appears, and allow notifications for vrtIQ (Android 13+: **Settings → Apps → vrtIQ → Notifications → Allow notifications**).
     2. Start the Android screen recorder (swipe down the Quick Settings shade → **Screen record**; on an Android emulator, use the **Record screen** button in the emulator toolbar).
     3. Show the first screen: **"Let vrtIQ time lift waits for you."** and the **"Allow location all the time"** panel that says timing runs "in the background when the app is closed". Hold for about 4 seconds.
     4. Tap **Turn on location all the time**. When Android asks for location permission, tap **While using the app**.
     5. On the vRTIQ App info screen that opens, tap **Permissions → Location → Allow all the time** (or **Allow all the time** on the next screen, depending on your Android version). Tap Back to return to vrtIQ. Allow notifications if prompted.
     6. Open **Lift times → Settings**. Show the Location & background timing section and the message **"Background location is on. vrtIQ can time lifts while the app is closed."**
     7. Press Home or lock the screen. Pull down the notification shade and show the ongoing notification **"vrtIQ lift timing — Timing lift waits in the background. Tap to open."** and the location indicator in the status bar. Keep this on screen for 3–4 seconds.
     8. If you are at Alpental or Summit at Snoqualmie-West, or you simulate a GPS route (see the next paragraph), show the app detecting a resort or lift terminal, then reopen the app and show the recorded wait or lift status. Stop the recording.
     - **If you cannot visit a resort:** use the Android emulator or a mock-location app on an Android phone to simulate a route through a ski area and a lift terminal. In Android Studio, open **Device Manager**, start a Pixel phone emulator, click the **…** (Extended controls) button → **Location**, and enter coordinates or load a route inside Alpental or Summit West. You can read the resort and lift-terminal coordinates in the admin tool's tracking-zone map editor (`/app/admin` → tracking zones). Record the emulator screen (it is still an Android device) or a real phone running a mock-location app. Do not use an iPhone video: Google requires an Android demonstration.
     - **Publish the video:** upload it to YouTube and set the visibility to **Unlisted** (not Private; Google reviewers cannot open Private videos), or upload it to Google Drive and set sharing to **Anyone with the link**. Paste the link in the declaration form. Do not use a link that requires a login.
   - **Precise location (Minimum Scope) declaration:** Google's Minimum Scope policy requires a declaration for every app that requests `ACCESS_FINE_LOCATION`. The form became available in Play Console in December 2026 and compliance is mandatory from 27 January 2027, so complete it now if it is shown. If asked which feature needs precise location, choose **Other** or the closest option and paste:

     > vrtIQ uses precise, persistent location only to detect ski lift-terminal areas and time chair rides automatically. The app needs accuracy of a few metres to tell when a rider enters a lift line, loads a chair, and reaches the top. Coarse location (about 100 metres to 3 kilometres) cannot detect those lift-terminal boundaries. The one-time Android location button cannot keep timing while the app is closed or the screen is locked, which is required for automatic lift wait timing. Riders turn this on themselves in Location settings. Raw coordinates stay on the phone.

   - **Foreground service declaration:** on the App content page, open **Foreground service permissions** (Google may call this **Foreground service declaration**), choose **Location** (the manifest uses `FOREGROUND_SERVICE_LOCATION`), and paste:
     - **Description:** "Runs a location foreground service while the rider has automatic lift timing on, so lift-terminal checks continue when the phone is in a pocket, the screen is locked, or the app is in the background. A persistent notification, 'vrtIQ lift timing — Timing lift waits in the background. Tap to open.', tells the rider the service is active. The rider starts it with 'Turn on location all the time' or from Location settings. Raw location stays on the phone and is never uploaded."
     - **User impact if deferred:** "If Android delays the service start, automatic timing starts later and a lift wait that begins right away may not be recorded until the next location check."
     - **User impact if interrupted:** "If Android pauses or restarts the service, lift-terminal checks pause and a ride in progress may be missed or under-counted until the service runs again."
     - **Use case:** choose **Geofencing** (or the closest option; you can enter "ski lift wait timing at lift-terminal geofences" if the form allows a custom description).
     - **Video:** use the same unlisted Android video if it shows the in-app step that turns timing on and the ongoing foreground-service notification while the app is in the background.
   - **Notifications:** if App content shows a notification section, explain that notifications are optional local alerts for pinned lifts and the next-lift suggestion, turned on only when the rider taps **Turn alerts on** or **Turn on notifications**; the ongoing **vrtIQ lift timing** notification is part of the location foreground service.
9. **All other App content sections** (for example Government apps, Financial features, Health apps, News apps): answer **No** or **Not applicable**. The app is a ski lift wait utility, not a news, health, financial, or government app.
10. Return to the App Dashboard. Any task still showing **Action required** must be opened and answered before a production release is possible.

### 4.8 Fill the store listing and store settings

1. In the left menu, open **Grow users → Store presence → Main store listing** (some accounts show **Store presence → Store listings → Default store listing**).
2. **Main store listing** tab:
   - **App name (30 characters max):** `vrtIQ — Lift Wait Times`
   - **Short description (80 characters max):** `Live lift waits, forecasts, and snow for Alpental & Snoqualmie West.` (68 characters). Do not add "Free", "Best", "#1", or "Download now" here; Google Play treats those as promotional or ranking claims in the short description.
   - **Full description (4,000 characters max):** copy everything between the lines below (the same text is in `marketing/ASO.md`):

     ```text
     Less waiting. More laps.

     vrtIQ is a free, independent lift-wait board for Alpental and Summit at Snoqualmie-West. Check the wait now, the forecast for when you arrive, and the best reachable next chair before you commit to a line.

     • Live lift waits from rider reports, with forecasts labeled as forecasts
     • Open lifts, wind holds, new snow, base depth, and status at a glance
     • Next-lift suggestions that follow open connections, including the West to Central crossover
     • Voice cues at the top of the chair
     • Last board works offline on the pass
     • No account, no pass login, no ads, no in-app purchases

     vrtIQ is not affiliated with or endorsed by Summit at Snoqualmie or any resort. Always follow resort signs, patrol instructions, and lift operator directions.
     ```

   - **App icon:** upload `store-assets/play-icon-512.png` (512×512 PNG).
   - **Feature graphic:** upload `store-assets/play-feature-graphic-1024x500.png` (1024×500 PNG).
   - **Phone screenshots:** upload all six files from `store-assets/android/` in this order (each is 1080×1920 PNG; each has a visible "Sample data · not live conditions" label):
     1. `screenshot-1-board.png` — At a glance: live board
     2. `screenshot-2-forecast.png` — forecast and live lift cards, ride times
     3. `screenshot-3-next-lift.png` — mode picker
     4. `screenshot-4-snow.png` — snow, on-hold and wind-hold lifts
     5. `screenshot-5-voice.png` — Voice settings with Heart loaded
     6. `screenshot-6-offline.png` — offline saved board
   - **Tablet, Chromebook, and XR screenshots:** leave empty (optional; the phone app is the current target).
   - **App preview video:** optional; leave empty unless you make one.
   - **AI-generated assets:** if Google Play asks whether a store asset was generated or edited with AI, answer truthfully. The current icons are original artwork and the screenshots are captures of the app placed in an original design; if you use an AI tool to edit a later asset, declare it.
   - Click **Save**.
3. In the left menu, open **Grow users → Store presence → Store settings**:
   - **App category:** Application type **Application**, category **Sports**. You can add up to five tags if useful (for example skiing or snowboarding tags), but only true ones. Save.
   - **Contact details:** email `ajmcallister27@gmail.com`; website `https://vrtiq.com`. Phone number is optional; leave it blank if you do not want it public. Save.
   - If a **Privacy policy** field appears in Store settings or Store listing, use `https://vrtiq.com/privacy.html`.

### 4.9 Test through Google Play (internal testing)

1. Remove the debug app from your phone before installing the Play version. The debug APK and the Play app have different signatures, and Android will not install one over the other. In Windows PowerShell run `& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" uninstall com.vrtiq.app`; on macOS/Linux run `adb uninstall com.vrtiq.app` (or the full path from 4.2). You can also uninstall vrtIQ in phone Settings.
2. In Play Console, open **Test and release → Testing → Internal testing** and click **Create new release**. If the button is greyed out, complete the outstanding tasks on the Dashboard.
3. Click **Upload** under **App bundles**, choose `android/app/build/outputs/bundle/release/app-release.aab`, and wait for the upload to finish. If Play shows an error here, see the troubleshooting table in 4.12.
4. On the first upload, Play asks you to set up **Play App Signing**. Keep the recommended option: **Let Google manage and protect your app signing key (recommended)**. Your upload key stays on your computer; Google keeps the separate app signing key. Click **Continue** or **Confirm**.
5. Leave the release name as it is (for example `1.0.0 (1)`) and enter release notes, for example: `First test release of vrtIQ.` Click **Next**, then **Save**, then **Review release**, then **Start rollout to Internal testing** and confirm.
6. After the first upload finishes, open **App content** again. If **Sensitive app permissions → Location permissions** or **Foreground service permissions** were not shown before, complete them now with the text, video script, and answers in 4.7. Also check **Policy status** for any newly listed requirement.
7. Open the **Testers** tab. Click **Create email list**, name it (for example `My testers`), add `ajmcallister27@gmail.com` and any other testers, and click **Save**. Tick the list and click **Save changes**.
8. Copy the **Join the test** / opt-in link shown on the Testers tab. On your phone, open that link while signed in to the same Google Account you added, tap **Become a tester** or **Accept invitation**, then install vrtIQ from the Google Play link. The Play version can take a few minutes to appear.
9. Run the test list from 4.2 on the Play-installed app. Check especially: live waits load from Render, **Allow all the time** location works, the **vrtIQ lift timing** notification stays while the screen is locked, voice cues work in airplane mode, and the offline board shows. If you find a bug, fix it, raise `versionCode` in `android/app/build.gradle`, rebuild and sign with 4.4, upload the new bundle to Internal testing, and test again.

### 4.10 Closed testing (new personal accounts) and production access

If you created a **personal** Google Play Console account after 13 November 2023, Google requires this step before production. Organization accounts and personal accounts created before that date can skip to 4.11.

1. **What Google requires:** a closed test with **at least 12 testers** who are **opted in continuously for at least 14 days** before you apply for production access. At least 12 testers must still be opted in on the day you apply. If a tester opts out and later opts back in, that tester's 14 days start again. Recruit 14–15 testers so one dropout does not reset your count. Internal testing (with your own email) does not count.
2. **Recruit testers:** ask friends, family, and colleagues who have a Google Account and an Android phone. They must accept the invite and keep the app installed and opted in for the whole 14 days. Tell them what to test: live board, At a glance, location permission and background timing, voice cues, offline mode, pinned lifts, and alerts. Keep a note of the feedback they send you; you will summarize it in the production application.
3. **Create the closed test:**
   - In Play Console, go to **Test and release → Testing → Closed testing**.
   - Select or create the closed track (one track is simplest: click **Manage track** on the initial closed test, or **Create track** and name it, for example `Closed test 1`).
   - On the **Testers** tab, create an email list with the 12+ tester email addresses (Google Accounts, usually Gmail addresses) and add the list to the track. Save.
   - On the **Releases** tab, click **Create new release**. You can reuse the signed bundle you already uploaded: click **Add from library** and choose the app bundle (or use **Promote release** if your Play Console shows it). If you built a new bundle, raise `versionCode` in `android/app/build.gradle`, rebuild and sign with 4.4, then upload it.
   - Enter release notes, for example: `First closed test of vrtIQ. Please test live waits, At a glance, location timing, voice cues, offline mode, and alerts. Send feedback to ajmcallister27@gmail.com.` Click **Next → Save → Review release → Start rollout to Closed testing**.
   - Copy the **Join the test** link from the Testers tab and send it to your testers. Each tester must: (1) open the link on their Android phone signed in to the Google Account you added, (2) tap **Become a tester** / **Accept invitation**, and (3) install vrtIQ from the Google Play link using that same account. If a tester sees "App not available for this account", they are using the wrong Google Account or were not added to the list.
4. **Keep the test running for 14 days.** Check **Test and release → Testing → Closed testing** to see the opted-in tester count. If the count drops below 12, the 14-day requirement is not met until you have 12+ testers who have stayed opted in for 14 continuous days. Read feedback in **Monitor and improve → Ratings and reviews → Testing feedback** and by email; fix real bugs with a new closed-test release (new `versionCode` each time).
5. **Apply for production access:** once 12+ testers have been opted in continuously for 14 days, go to the app **Dashboard** and click **Apply for production**. Answer the three sections truthfully; do not invent feedback:
   - **About your closed test:** say how you recruited testers, which features they used, and what feedback you received. Example: "I recruited 14 testers from friends and family. They installed the app from Google Play and used the live board, At a glance, location timing, voice cues, offline mode, and pinned lift alerts. Feedback collected by email included [list the real items, for example: first-run text was unclear; a button was hard to tap; a card did not show snow on a closed lift]. I fixed [list what you fixed]."
   - **About your app:** target audience "skiers and snowboarders at Alpental and Summit at Snoqualmie-West, ages 13 and up"; value "free, no-account live lift waits, arrival forecasts, snow, the best reachable next lift, an offline board, and offline voice cues"; first-year install estimate "0–1,000" or a range you expect.
   - **About your production readiness:** describe changes made from tester feedback and how you confirmed the app is ready (for example: installed from Google Play on real phones; tested location timing with the screen locked; tested voice cues in airplane mode; completed App content; privacy policy matches the data answers).
   - Click **Apply**. Google emails the account owner with the result; review usually takes 7 days or less. Keep the closed test running until you are approved. If Google asks for more testing, keep the testers opted in and reply with the requested details.

### 4.11 Publish to production

1. After production access is approved, go to **Test and release → Production**.
2. Open **Countries/regions**, click **Add countries/regions**, select **United States** (you can add more countries later), and save.
3. Open **Releases** and click **Create new release**. If Play offers **Promote release** from Closed testing, use it. Otherwise upload the signed bundle (use **Add from library** for the same bundle, or if you built a new one, raise `versionCode` first and upload the new `app-release.aab`).
4. Enter release notes, for example: `First release: live lift waits, forecasts, snow, next-lift picks, offline board, and offline voice cues for Alpental and Summit at Snoqualmie-West.`
5. Click **Next → Save → Review release**. Check that the review page shows no errors: store listing complete, App content complete, countries selected, signed bundle, target API 36. Click **Start rollout to Production** and confirm.
6. Google reviews the first production release. It can take several days (up to 7 days or longer; location declarations may add time). Watch your email and the Play Console **Publishing overview** / **Policy status**. If Google rejects or asks questions, read the exact reason, fix the app or listing, and reply/resubmit.
7. After approval, the app goes live on Google Play. Open `https://play.google.com/store/apps/details?id=com.vrtiq.app` in a phone browser or search Google Play for **vrtIQ**, install the public build, and run the test list once more. Then add the Play Store link to the landing page and social bios.

**Every future Android update:** change `versionCode` to a new number (and `versionName` if the public version changes) in `android/app/build.gradle` → `npm ci` (if packages changed) → repeat the build and verify commands in 4.4 (on Windows, use the PowerShell blocks that set `$jdk` and `JAVA_HOME`) → upload in **Test and release → Production → Create new release** → add release notes → review → roll out. Never reuse a `versionCode` or share your keystore.

### 4.12 Android troubleshooting

| What you see | Why | What to do |
| --- | --- | --- |
| `SDK location not found` | Gradle cannot find the Android SDK | Open the `android` folder in Android Studio once (it creates `android/local.properties`), or create `android/local.properties` with `sdk.dir=...` as shown in 4.2. |
| `Unsupported class file major version 69` (or a Java 25 error from Gradle) | Gradle 8.14.3 ran on Android Studio's Java 25 | Download JDK 21 in Android Studio as shown in 4.1. In PowerShell, set `$jdk` to the JDK 21 folder and `$env:JAVA_HOME = $jdk` (see 4.1). In Android Studio, set **Gradle JDK** to the downloaded `temurin-21...` entry and sync. |
| `invalid source release: 21`, `Unsupported class file major version`, or other Gradle Java errors | Gradle is using the wrong Java version, or the JDK 21 folder was not found | In PowerShell run `& "$jdk\bin\java.exe" -version`; it must say `21.`. If `$jdk` is empty, find the downloaded JDK 21 in the Location shown in the Download JDK dialog (default `C:\Users\YOURNAME\.jdks`) and set `$jdk` to that folder (see 4.1). In Android Studio, set **Gradle JDK** to the downloaded JDK 21 and sync. |
| `Failed to install the following SDK components` or `android-36` / `Build-Tools 36.0.0` missing | Android SDK Platform 36 or Build-Tools 36.0.0 is not installed | Android Studio → SDK Manager → install **Android 16.0 (API 36)** and **Android SDK Build-Tools 36.0.0**; click Apply and accept licenses. |
| PowerShell says a command is not recognized (`keytool`, `jarsigner`, `adb`, or `node`) | The tool is not on PATH, or the command is typed in Git Bash | Use PowerShell as shown in the Windows command note in 4.1. Close and reopen PowerShell after you install Node. You do not need `keytool` or `jarsigner` on PATH: call them from the JDK 21 folder with `& "$jdk\bin\keytool.exe"` and `& "$jdk\bin\jarsigner.exe"` as shown in 4.3 and 4.4. For `adb`, use the full path from 4.2. Do not use `java` directly; use `& "$jdk\bin\java.exe"`. |
| `.\gradlew.bat` is not recognized | PowerShell is not in the `android` folder, or the command is typed in Git Bash | Check that the prompt ends with `android>`. If not, run `cd android` again, or open the `android` folder in File Explorer with **Open in Terminal**. Do not use Git Bash. |
| PowerShell says running scripts is disabled or blocked (`UnauthorizedAccess` or `PSSecurityException`), or `npm.ps1` / `npx.ps1` cannot be loaded | Windows execution policy blocks `.ps1` scripts. It does not block `.bat` or `.cmd` files. | Use `npm.cmd` and `npx.cmd` as shown in the Windows blocks of this guide (for example `npm.cmd ci`, `npm.cmd run build:native`, `npx.cmd cap sync android`). Or run `Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser` once, then close and reopen PowerShell. |
| `adb` is not recognized, or the phone is not listed | Platform-Tools not on PATH, USB mode, cable, or debugging prompt | Use the full `adb` path from 4.2. Unlock the phone and accept **Allow USB debugging**. Set the phone's USB mode to **File transfer**. Try another USB cable/port. On Windows, install **Google USB Driver** in SDK Manager. `adb devices` must show `device`, not `unauthorized`. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` or "App not installed" when installing over another copy | The old app has a different signature (for example the debug build vs the Play build) | Run `adb uninstall com.vrtiq.app` (Windows PowerShell: `& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" uninstall com.vrtiq.app`), or uninstall vrtIQ in phone Settings, then install again. |
| `jarsigner` says the bundle is unsigned, or the output is `app-release-unsigned.aab` | The four `VRTIQ_ANDROID_*` values were not read | Check `~/.gradle/gradle.properties` (outside the repo) for the exact four names, the keystore path (forward slashes on Windows), and the passwords and alias. Confirm `~/keys/vrtiq-upload.jks` exists. Run `./gradlew bundleRelease` again (Windows `.\gradlew.bat bundleRelease` after setting `$jdk` and `$env:JAVA_HOME` as in 4.1). |
| Play Console says the app bundle is not signed or was signed with a debug certificate | You uploaded the debug APK or an unsigned/incorrectly signed bundle | Upload only `android/app/build/outputs/bundle/release/app-release.aab` after `jarsigner -verify` prints `jar verified.` |
| Play Console says "Version code 1 has already been used" | Every uploaded bundle needs a new version code | Raise `versionCode` by 1 in `android/app/build.gradle`, rebuild and sync, run `bundleRelease`, upload the new bundle. |
| Play Console says the target API level is too low | Google Play requires API 36 for new apps and updates | Do not lower `targetSdkVersion` in `android/variables.gradle` (it is 36). Rebuild with `npm run build:native` and `npx cap sync android` (Windows PowerShell: `npm.cmd run build:native` and `npx.cmd cap sync android`). |
| Play Console says the package name is already in use or does not match | The console package must match the app bundle's `com.vrtiq.app`, and package names are permanent | If it does not match, use `com.vrtiq.app` in the console. If another developer already owns `com.vrtiq.app`, stop: the app ID must be changed in the project before the first upload. |
| **Create new release** is greyed out | Setup tasks are incomplete | Open the app Dashboard and finish every item under "Set up your app" (App content declarations and store listing). |
| Play rejects or questions the background location declaration | Video or text did not show the in-app disclosure, prompts, and background use | Use the script in 4.7: show the first-run disclosure, **While using the app**, the **Allow all the time** Settings step, and the ongoing **vrtIQ lift timing** notification while the app is locked/closed. Make sure the video link is **Unlisted** (not Private) and recorded on Android. |
| Install from Play test link says "App not available for this account" | Phone is signed in to a different Google Account, or the tester was not added | Add that exact Google Account to the tester list, open the opt-in link again, accept, and install from Play. |
| Phone does not show the ongoing **vrtIQ lift timing** notification | Notifications are off for the app on Android 13+ | Phone **Settings → Apps → vrtIQ → Notifications → Allow notifications**. The foreground service still runs, but the notification must be allowed to appear in the shade. |

---

## 5. iPhone: build, test, and publish to the App Store

This section assumes you have never published an app. Building and uploading the iPhone app needs a **Mac**. Do the steps in order.

**Facts about this app you will need in the consoles:**

| Item | Value |
| --- | --- |
| iOS bundle ID | `com.vrtiq.app` (must match in Xcode and App Store Connect; it cannot be changed after a build is uploaded) |
| App name on the App Store | `vrtIQ: Lift Wait Times` (22 characters; limit 30) |
| Subtitle | `Alpental + Snoqualmie waits` (27 characters; limit 30) |
| Version / build | `MARKETING_VERSION 1.0.0`, `CURRENT_PROJECT_VERSION 1` |
| Cost to publish | US$99 per year for the Apple Developer Program |
| Xcode requirement | Xcode 26 or later with the iOS 26 SDK since 28 April 2026 (Xcode 27 / iOS 27 SDK required from April 2027). Install the newest Xcode your Mac supports. |
| Minimum iOS version | iOS 15.0 (meets Apple's current iOS 13 minimum and the April 2027 iOS 15 minimum) |
| Device family | iPhone only (`TARGETED_DEVICE_FAMILY = 1`), so App Store Connect requires only iPhone screenshots, not iPad screenshots |
| Price | Free, no ads, no in-app purchases, no public login |

### 5.1 Install what you need on the Mac

1. **A Mac** running the newest macOS that supports the current Xcode, with at least 30 GB of free disk space and a stable internet connection.
2. **Xcode** from the Mac App Store:
   - Open the App Store, search for **Xcode**, click **Get** / **Install**, and enter your Apple Account password. Xcode is a large download (tens of GB); wait for it to finish.
   - Open **Xcode** once from Applications. Click **Install** when it offers additional components and enter your Mac password. If it asks to install the iOS platform, allow it and wait.
   - Check the version: top menu **Xcode → About Xcode**. It must be **Xcode 26 or later** for App Store uploads. If an update is offered, install it before archiving. If your Mac cannot run Xcode 26 or later, you need a newer Mac.
   - Sign in to Xcode with your Apple Account: **Xcode → Settings… → Accounts → + → Apple ID**, then sign in. Use the same Apple Account that you will enroll in the Apple Developer Program. Click **Download Manual Profiles** only if Xcode asks; automatic signing will do the rest.
3. **Node.js 24** (this project requires Node `>=24.0.0 <25.0.0`; Node 24.22.1 is known to work):
   - Download the **v24.x LTS** macOS installer from <https://nodejs.org/en/download> and run it with the default options.
   - Open **Terminal** (Applications → Utilities → Terminal), run `node -v`, and confirm it prints `v24.` followed by a version. Close and reopen Terminal after installing.
4. **An iPhone** with a USB cable (Lightning or USB-C as fits your iPhone). The Simulator can run the app, but the barometer, background location, and battery behavior need a real iPhone.

### 5.2 Join the Apple Developer Program (once)

1. Go to <https://developer.apple.com/programs/enroll/> and click the enrollment link (or use the **Apple Developer** app on your iPhone: **Account → Enroll Now**). Sign in with an **Apple Account that has two-factor authentication turned on**.
2. Choose the account type:
   - **Individual / Sole proprietor** (simplest for one person): use your **legal first and last name** and your legal address (no P.O. boxes). Your legal name is shown as the seller on the App Store; do not use an alias, nickname, or company name in the name fields. You need a phone number, email, and a credit or debit card for the US$99 yearly fee (charged in your local currency). Apple may ask for identity verification. Enrollment often takes 24–48 hours and can take longer.
   - **Organization**: use your registered legal entity's name and address and a D-U-N-S number (free from Dun & Bradstreet; it can take several days). Choose this only if the app should be sold by a registered company. You can add team members later.
3. Finish enrollment and pay the annual fee. When approved, you can sign in to App Store Connect at <https://appstoreconnect.apple.com> with the same Apple Account.
4. Accept any pending agreements:
   - On your first sign-in to App Store Connect, accept the prompts. The **Account Holder** (you) must accept the Apple Developer Program License Agreement before you can create an app.
   - Open **Business** (top of the page) → **Agreements, Tax, and Banking**. If an agreement is listed as waiting for acceptance, click **View and Agree to Terms** and accept it. vrtIQ is free with no in-app purchases, so you do **not** need the **Paid Applications Agreement**, tax forms, or bank details. (If you later charge money or add in-app purchases, those become required.)

### 5.3 Build and run the app on your iPhone

1. In Terminal, go to the project folder and run:

   ```bash
   npm ci
   npm run build:native
   npx cap sync ios
   npx cap open ios
   ```

   - `npm ci` installs the exact packages and applies the background-location patch.
   - `npm run build:native` builds the web app with API address `https://vrtiq.onrender.com/api/v1`.
   - `npx cap sync ios` copies the web app into the iOS project and updates the Swift Package dependencies.
   - `npx cap open ios` opens `ios/App/App.xcodeproj` in Xcode. The project uses Swift Package Manager; you do **not** need CocoaPods.

2. The first time the project opens, Xcode downloads the Swift packages from the internet. Wait for the activity progress at the top to finish. Click **Trust & Enable** if Xcode asks about plugins.
3. Set up signing:
   - In Xcode's left sidebar (Project navigator), click the blue **App** project icon at the top. In the main view, under **TARGETS**, select **App**.
   - Open the **Signing & Capabilities** tab. Tick **Automatically manage signing**. In the **Team** drop-down, choose your name or team from the Apple Developer Program. Wait for the spinner to finish.
   - Confirm the **Bundle Identifier** is `com.vrtiq.app`. If Xcode shows a red error that this identifier is not available, change it to a unique reverse-DNS ID you control (for example `com.yourname.vrtiq`). You must use that exact ID in App Store Connect, and it cannot be changed after a build is uploaded. (If you change the bundle ID in Xcode only, Android is not affected; keep a note of it.)
   - Do not add capabilities. `UIBackgroundModes = location` and the location/barometer usage descriptions are already in `ios/App/App/Info.plist`; `App/PrivacyInfo.xcprivacy` is already in the app target.
4. Prepare the iPhone:
   - Connect the iPhone to the Mac with the cable and unlock it. If the iPhone asks **Trust This Computer?**, tap **Trust** and enter the passcode.
   - Turn on **Developer Mode** if Xcode asks (or when the phone is connected and Xcode is open): on iPhone open **Settings → Privacy & Security → Developer Mode**, turn **Developer Mode** on, tap **Restart**, then unlock the phone and confirm **Turn On** after restart. The Developer Mode switch appears only after the iPhone has been connected to Xcode once.
5. In Xcode's top toolbar, open the run destination menu (next to the **Run ▶** button) and select **your iPhone's name** (not "iPhone 16 Pro Simulator" or another simulator). Click **Run ▶**. The first build can take several minutes. Xcode builds, installs, and opens vrtIQ on the iPhone.
6. If the iPhone shows a message that the developer is not trusted, open iPhone **Settings → General → VPN & Device Management**, tap your Apple ID / developer app entry, tap **Trust "…"**, and open vrtIQ again.
7. Test on the iPhone:
   - First screen: **"Let vrtIQ time lift waits for you."** with the **"Allow location all the time"** panel. Tap **Continue without location** first to check the board loads (it needs internet on the first load).
   - Open **Lift times & controls** and check the live board, snow cards, open/hold/closed cards, the mode picker on At a glance, and the **Resorts** comparison.
   - **Location and background timing:** with a fresh install (or after deleting and reinstalling the app), open the app and tap **Turn on location all the time**. iOS asks for location: tap **Allow While Using App**. When iOS asks again (or in iPhone **Settings → Privacy & Security → Location Services → vrtIQ**), choose **Change to Always Allow** / **Always**. Confirm the app shows **"Background location is on. vrtIQ can time lifts while the app is closed."** (Open **Lift times → Settings → Location settings** to see the status or tap **Allow all the time** if the prompt did not appear.) The location arrow appears in the status bar while tracking is on.
   - **Alerts and motion:** tap **Turn alerts on** on At a glance and allow notifications when iOS asks (if it does not ask, check **Settings → Notifications → vrtIQ → Allow Notifications**). On a real chair, allow Motion & Fitness if iOS asks; barometer motion is used while riding.
   - **Voice cues:** open **Lift times → Settings → Voice cues → Voice settings**. Pick **Heart** (default) or **Michael**, tap **Test voice**, and turn on voice cues. After it says the voice is loaded and ready, turn on airplane mode and tap **Test voice** again; it must speak offline.
   - **Offline board:** with airplane mode on, reopen the app and confirm At a glance shows **Offline · saved** with the saved board.
   - **Background timing and battery:** turn on location, lock the screen, and move around a resort or lift terminal. On a real iPhone, confirm the location indicator stays visible while the screen is locked for 10–15 minutes, wait reports sync, and battery use is reasonable. Pin a lift with the star and test a pinned-lift alert. If you cannot visit a resort, use a simulated location in the iOS Simulator (**Features → Location → Custom Location**), but remember that the Simulator cannot test real background behavior, barometer input, or battery use; test on a real iPhone before release.

### 5.4 Create the app record in App Store Connect

You must create the app record before you can upload a build.

1. Sign in at <https://appstoreconnect.apple.com>. If prompted, accept any agreement. Click **Apps** → the **+** button at the top left → **New App**.
2. Fill the dialog:
   - **Platforms:** tick **iOS** only. Leave macOS, tvOS, and visionOS unticked.
   - **Name:** `vrtIQ: Lift Wait Times` (limit 30 characters). If Apple says the name is already taken, choose a close name that still starts with vrtIQ (for example `vrtIQ: Lift Wait App`), and use the same name in the version page.
   - **Primary Language:** English (U.S.).
   - **Bundle ID:** choose **`com.vrtiq.app`** (the exact Bundle Identifier from Xcode). If it is not in the list yet, Xcode has not registered it with your Team: go back to Xcode, select your paid Team under **Signing & Capabilities**, and click **Run ▶** on your iPhone once; Xcode registers the App ID. Reload the New App dialog. If it still does not appear, create an explicit App ID for `com.vrtiq.app` in the Apple Developer portal (**Certificates, Identifiers & Profiles → Identifiers → + → App IDs → App**), then reload App Store Connect. If you changed the bundle ID in Xcode to avoid a conflict, choose that same new ID here.
   - **SKU:** `vrtiq-ios-001` (an internal reference code; users never see it. You cannot change it later, so keep this value.)
   - **User Access:** **Full Access**.
   - Click **Create**. The app appears in **Apps** with the status **Prepare for Submission**.
3. In the app's left sidebar, open **General → App Information** and fill:
   - **Subtitle:** `Alpental + Snoqualmie waits` (limit 30 characters).
   - **Primary Category:** **Sports**. **Secondary Category** (optional): **Weather**.
   - **Content Rights:** answer **Yes** — the app contains, shows, or accesses third-party content (public weather and snow data, and factual resort and lift names/status). The app does not use resort logos, trail maps, photos, or videos.
   - **Age Rating:** click **Set Up Age Ratings** (or **Edit**):
     - In-App Controls & Capabilities: leave all unticked / **None**.
     - Answer **No** or **None** to every content question: violent or scary content, sexual content, nudity, profanity, alcohol, tobacco or drugs, gambling, simulated gambling, loot boxes, contests, horror, medical or treatment information, user-generated content, social media, messaging and chat, and advertising.
     - **Shared Location:** answer **No**. vrtIQ never shares a rider's location with other users or online.
     - **Dating and Relationships:** answer **No**.
     - **Unrestricted Web Access:** answer **No** (the app has no web browser).
     - Click **Save**. The age rating should be **4+**. If it is higher, reopen the questionnaire and check that every answer is No/None.
4. Set **App Privacy**: in the left sidebar under **General**, click **App Privacy** → **Get Started** (or **Edit**):
   - **Do you or your third-party partners collect data from this app?** **Yes**.
   - **Data types:** open **Usage Data** and tick **Other Usage Data**. Then open **Identifiers** and tick **Device ID**. Do not tick Location, User ID, Diagnostics, Contacts, Contact Info, Health & Fitness, Purchases, Browsing History, Search History, or any other type.
   - For **Other Usage Data** (anonymous lift IDs, wait times, chair motion summaries, and app state), answer:
     - **Collected:** Yes.
     - **Linked to the user's identity:** **No** (there is no account).
     - **Used for tracking purposes:** **No**.
     - **Purposes:** tick **App Functionality** and **Analytics**.
   - For **Device ID** (the random app key the phone creates and sends), answer:
     - **Collected:** Yes.
     - **Linked to the user's identity:** **No** (the server keeps only a daily rotating hash, never the raw key, and there is no account).
     - **Used for tracking purposes:** **No**.
     - **Purposes:** tick **App Functionality** and **Analytics**.
   - **Privacy Policy URL:** paste `https://vrtiq.com/privacy.html`.
   - Click **Save** / **Publish**.
   - The app's privacy manifest (`ios/App/App/PrivacyInfo.xcprivacy`) already declares the same two data types (Other Usage Data and Device ID; not linked, not used for tracking, App Functionality and Analytics). Keep it in sync if you add or remove data later.
   - What this covers: Other Usage Data covers anonymous lift IDs, wait times, chair motion summaries (moving/stopped, source, duration), and app state. Device ID covers the random app key the phone creates so the server can count app use with a daily rotating hash. Raw GPS coordinates, road/location history, barometer readings, and altitude stay on the phone and are never sent. There are no ads, no third-party analytics or crash SDKs, and no tracking. If you later add any SDK or account feature, update App Privacy before uploading.
5. Set **Pricing and Availability**: in the left sidebar under **General**, open **Pricing and Availability**.
   - **Price:** choose **Free** (or $0.00). Do not add in-app purchases.
   - **Availability:** click **Edit** next to Availability (or **Countries or Regions**), clear "All countries or regions" if it is selected, tick **United States** (you can add more countries later), and save. Limiting the first launch to the United States keeps tax and European trader rules simpler; vrtIQ covers two US ski areas.

### 5.5 Fill the App Store version page (1.0.0)

In the left sidebar under **iOS App**, click **1.0.0 Prepare for Submission** (or the version Apple created for your app). Save each section after you fill it.

1. **App Previews and Screenshots** (under **Product Page Information**, or use **Asset Library → + → Upload Previews and Screenshots**):
   - Choose the required iPhone size slot: **iPhone with Dynamic Island (medium display)** (App Store Connect may label it as the 6.3-inch iPhone display; accepted sizes are **1206×2622** or **1179×2556**). Do not look for a 6.9-inch slot; the required slot is the medium display class.
   - Upload all six files from `store-assets/ios/` in this order (each is 1206×2622 PNG, RGB with no transparency, and has a visible "Sample data · not live conditions" label):
     1. `screenshot-1-board.png` — At a glance: live board
     2. `screenshot-2-forecast.png` — forecast and live lift cards, ride times
     3. `screenshot-3-next-lift.png` — mode picker
     4. `screenshot-4-snow.png` — snow, on-hold and wind-hold lifts
     5. `screenshot-5-voice.png` — Voice settings with Heart loaded
     6. `screenshot-6-offline.png` — offline saved board
   - Leave any optional size tabs (for example 6.5-inch) empty; Apple scales the required set. You do **not** need iPad screenshots because the project is set to iPhone only (`TARGETED_DEVICE_FAMILY = 1`). If you later add iPad support in Xcode, Apple will require at least one 13-inch iPad screenshot (2064×2752 or 2048×2732).
   - **App previews** (videos) are optional. Leave them empty.
2. **Promotional Text** (170 characters max):

   ```text
   Live lift waits, arrival forecasts, and the best reachable next lift for Alpental and Summit at Snoqualmie-West. Free. No account.
   ```

3. **Description** — paste the full Apple description below (the same text is in `marketing/ASO.md`):

   ```text
   Less waiting. More laps.

   vrtIQ is a free, independent lift-wait board for Alpental and Summit at Snoqualmie-West. See what the wait looks like now, what it is likely to be when you arrive, and which chair to ride next.

   LIVE WAITS AND HONEST FORECASTS
   Wait numbers come from rider reports when available. Forecasts are clearly labeled as forecasts. A closed lift is never shown as a zero-minute wait.

   THE BEST NEXT LIFT YOU CAN REACH
   After a run, vrtIQ suggests the next reachable chair through open connections. If the Wildside crossover to Central is closed, it will not send you across.

   SNOW, STATUS, AND WIND
   Check new snow, base depth, lift status, and wind holds before you leave the lot. Recheck after lunch when lines move.

   HANDS-FREE AND OFFLINE
   Voice cues read the next-lift call at the top of the chair. The last saved board works when service drops on the pass.

   FREE. NO ACCOUNT. NO ADS.
   No sign-up and no pass required. vrtIQ is pass-agnostic and works for Ikon, Epic, Indy, and day-ticket riders.

   INDEPENDENT GUIDE
   vrtIQ is not affiliated with or endorsed by Summit at Snoqualmie or any resort. Always follow resort signs, patrol instructions, and lift operator directions.
   ```

4. **Keywords** (100 characters max, comma-separated, no spaces):

   ```text
   alpental,snoqualmie,summit,ski,snowboard,snow,forecast,lines,west,pnw,pass
   ```

5. **Support URL** (required): `https://vrtiq.com/contact.html`
6. **Marketing URL** (optional): `https://vrtiq.com`
7. **Version:** `1.0.0` (must match `MARKETING_VERSION` in Xcode).
8. **Copyright:** `2026 YOUR LEGAL NAME` — use the legal name on your Apple Developer account (for example, `2026 Andrew McAllister` if that is your legal name).
9. **Build:** click **+** / **Select a build** and choose Build `1` (version 1.0.0) after it finishes uploading and processing (section 5.6). If no build is listed, upload it first.
10. **App Review Information**:
    - **Sign-in required:** leave unticked / **No**. There is no login.
    - **Contact Information:** enter your first name, last name, phone number, and email `ajmcallister27@gmail.com`. Use a phone and email you will check during review.
    - **Notes:** paste this text:

      > vrtIQ is free, has no ads and no in-app purchases, and needs no account or login. The app shows live lift waits, forecasts, snow, and next-lift suggestions for Alpental and Summit at Snoqualmie-West. The board and voice cues work without location or motion permissions. Location and motion permissions are optional and are used only on the phone for lift timing; raw GPS coordinates, barometer readings, and altitude are never sent. Background location is optional and is explained in the app before the system prompt: the rider taps "Turn on location all the time", chooses "Allow While Using App", then chooses "Change to Always Allow" when iOS asks again (or sets Settings → Privacy & Security → Location Services → vrtIQ → Always). Background location is used only to detect lift-terminal areas and time lift rides automatically, with low-power checks outside resorts and a pause when the phone is still. Voice cues are made on the phone and work offline after installation. The app shows "No open lifts" when lifts are closed. Privacy policy: https://vrtiq.com/privacy.html.

    - If you record a short iPhone demo video (for example, showing the location prompts and the location arrow with the screen locked), add an unlisted link in Notes or attach it. Apple may ask for a demo video when an app uses background location; having one ready speeds up review.
11. **Version Release:** choose **Manually release this version** (recommended for your first launch, so you can check the approved build before it goes public). With this choice, after approval you click **Release This Version** yourself. Automatic release is also allowed.
12. Click **Save** in the top right.

### 5.6 Archive, upload, and test with TestFlight

1. In Xcode, set the build number. Select the **App** project → target **App** → **General** tab → **Identity**:
   - **Version:** `1.0.0` (this must match the version page in App Store Connect).
   - **Build:** `1`. Every upload to App Store Connect needs a new, higher Build number (1, then 2, then 3…). The short version string can stay `1.0.0` while you upload several builds.
2. In Xcode's top toolbar, choose **Any iOS Device (arm64)** (some Xcode versions show **Any iOS Device**) as the run destination. **Product → Archive** is greyed out while a simulator is selected.
3. Click **Product → Archive** in the menu bar. Wait for the build to finish; the **Organizer** window opens with the new archive.
4. In Organizer, click **Distribute App** → **App Store Connect** → **Upload** → **Next**. Keep the default options (including "Upload your app's symbols") → **Next** → review signing (Automatic, your Team) → **Upload**. Wait for **Upload Successful** with a green check.
5. Wait for processing. In App Store Connect, open the app → **TestFlight** tab (or the **iOS Builds** section on the version page). The build shows **Processing** for about 10–60 minutes, then becomes available. If App Store Connect asks about **Export Compliance**, the app's `Info.plist` already sets `ITSAppUsesNonExemptEncryption = false` (standard HTTPS only). If asked anyway, choose that the app uses only standard/exempt encryption (HTTPS) and does not use proprietary encryption.
6. Test the build with TestFlight:
   - In App Store Connect → your app → **TestFlight** tab → in the sidebar under **Internal Testing**, click **+** next to it. Name the group (for example `VrtIQ Testers`) and click **Create**. Turn on **Enable automatic distribution** if offered.
   - Add yourself as an internal tester: click **+** next to **Testers**, select your name/email (you must be an App Store Connect user; as Account Holder you already are), and click **Add**. Make sure Build `1` is added to the group (add it manually if automatic distribution is off).
   - On your iPhone, install **TestFlight** from the App Store. Open TestFlight with the same Apple Account, accept the invite email or enter the redeem code, select **vrtIQ**, and tap **Install**. Internal testing does not need Apple's Beta App Review (only external testing does).
   - Run the full iPhone test list from 5.3 on the TestFlight build: launch, location **Allow While Using App** then **Change to Always Allow**, live board, At a glance, Resorts, Voice settings with Heart and **Test voice**, airplane-mode voice cues and offline board, pinned lift alerts, screen-locked background timing/location arrow, and battery use.
7. If you find a bug, fix the code, run `npm run build:native` and `npx cap sync ios`, raise **Build** in Xcode (to `2`), archive, and upload again. Then select the new build on the 1.0.0 version page. Repeat until the TestFlight build passes your checks.

### 5.7 Submit for review and release

1. In App Store Connect → your app → **iOS App → 1.0.0**, confirm every section is complete: screenshots (six, medium Dynamic Island slot), description, keywords, support URL, copyright, the newest Build selected (Build `1`, or `2` and higher if you uploaded fixes), App Privacy (Other Usage Data and Device ID), App Information (category, content rights, 4+ age rating), and free price/United States availability.
2. Click **Add for Review** at the top right, then click **Submit to App Review** in the submission page. Answer the export compliance question if it appears (standard HTTPS only; `ITSAppUsesNonExemptEncryption` is already false). Confirm the submission.
3. Watch the app status and email. Review usually takes 24–48 hours or a few days. Status moves through **Waiting for Review → In Review → Pending Developer Release** (with manual release) or **Ready for Sale** / **Rejected**.
4. If Apple rejects the app, open **Resolution Center** in App Store Connect and read the exact guideline and message. Fix the issue, reply in Resolution Center with what you changed, and resubmit. If you changed the app, upload a new build with a higher **Build** number and select it on the version page. Common first-app issues are missing background-location explanation (use the Notes above and add a demo video if asked), screenshots that do not match the app, or App Privacy answers that do not match the privacy policy.
5. When approved with manual release, open the app's version page and click **Release This Version**. (With automatic release, Apple publishes it for you.) The app appears on the App Store in the United States within a few hours to a day. Open `https://apps.apple.com/` and search for **vrtIQ**, or open the App Store app on your iPhone, install the public build, and run the test list once more. Then add the App Store link to the landing page and social bios.

**Every future iOS upload:** raise **Build** (`CURRENT_PROJECT_VERSION`) to a number you have never uploaded; raise **Version** (`MARKETING_VERSION`) for a new public version such as `1.0.1`; run `npm ci` only if packages changed, then `npm run build:native` and `npx cap sync ios`; archive and upload from Xcode; fill **What's New in This Version**; and submit. Never reuse a Build number for the same version. If the app's UI changed, replace the six store screenshots for the new version and keep the sample-data label on any screenshot that uses seeded data.

### 5.8 iPhone troubleshooting

| What you see | Why | What to do |
| --- | --- | --- |
| `xcrun: error: unable to find utility "xcodebuild"` or `requires Xcode` | Only the Command Line Tools are selected, or Xcode is not installed | Install Xcode from the Mac App Store, open it once, and in Terminal run `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer` (enter your Mac password). |
| `pod: command not found` when syncing | This project uses Swift Package Manager, not CocoaPods | Do not install or run CocoaPods. Run `npm ci` first, then `npm run build:native` and `npx cap sync ios`, and open `ios/App/App.xcodeproj` in Xcode. |
| **No profiles for `com.vrtiq.app` were found** / signing errors | No Team selected, not signed in, or the bundle ID is registered to another team | Xcode → Settings → Accounts: sign in with the paid Apple Account. Target **App** → **Signing & Capabilities** → tick **Automatically manage signing** → choose your Team. If the bundle ID is owned by another team, change the Bundle Identifier to a unique ID of your own (for example `com.yourname.vrtiq`) and use it in App Store Connect too. |
| **Failed to register bundle identifier** / "not available" | The ID is already used by another Apple Developer team, or Xcode is still using a free (Personal Team) account | Choose a unique reverse-DNS bundle ID and use it in both Xcode and App Store Connect. Make sure the Team is your paid Developer Program team, not "(Personal Team)". |
| **Archive** is greyed out | A simulator is selected as the run destination | Choose **Any iOS Device (arm64)** (or **Any iOS Device**) in the destination menu, then **Product → Archive**. |
| **No accounts with App Store Connect access** / unable to sign in during upload | Xcode not signed in with the Apple Account, agreements not accepted, or account lacks App Manager/Admin role | Xcode → Settings → Accounts → add your Apple Account. In App Store Connect accept pending agreements as Account Holder. The Apple Account must be the one enrolled in the paid program. Restart Xcode and try again. |
| iPhone is not listed as a run destination | Phone locked, not trusted, Developer Mode off, cable problem, or Xcode needs an update | Unlock the iPhone and tap **Trust**; turn on **Settings → Privacy & Security → Developer Mode** (toggle appears after connecting to Xcode), restart the phone, and reconnect. Try another Apple-certified cable/port. Update Xcode and iOS if they are too old for each other. |
| App installs but the iPhone says **Untrusted Developer** | The developer certificate is not trusted on the device | iPhone **Settings → General → VPN & Device Management** → tap your developer certificate → **Trust**. |
| Xcode upload says **The bundle identifier does not match** / no app record | App Store Connect record missing, wrong bundle ID, or wrong team | Create the app record in 5.4 with the exact Bundle ID `com.vrtiq.app` (or your chosen unique ID), and confirm Xcode uses the same ID and Team. |
| Build stays in **Processing** or shows **Missing Compliance** | Apple is still processing, or export compliance is unanswered | Wait 10–60 minutes. If TestFlight asks about export compliance, answer that the app uses only standard HTTPS/TLS encryption exempt under the rules (`ITSAppUsesNonExemptEncryption = false` is already in `Info.plist`). |
| The TestFlight build is not shown in TestFlight | The build is not added to your internal group, automatic distribution is off, or the invite is unaccepted | In App Store Connect → TestFlight → Internal Testing → your group: add the build and yourself as a tester. On iPhone, open TestFlight with the same Apple Account and accept the email invite or redeem code. |
| App Store Connect asks for iPad screenshots or rejects the iPhone screenshot size | The project was changed to support iPad, or the wrong image size was uploaded | Keep the project iPhone only (`TARGETED_DEVICE_FAMILY = 1`, set in this repo; in Xcode, Target **App → General → Supported Destinations** should show iPhone only). Upload the 1206×2622 files from `store-assets/ios/` to the **iPhone with Dynamic Island (medium display)** slot. |
| App Review rejects for background location | Notes did not explain the feature, or reviewer could not test it | Use the exact Review Notes from 5.5. Explain that location is optional, shown in the in-app disclosure before the prompt, and used only for lift-terminal wait timing; offer a short demo video link if you have one. |

---

## 6. Files and URLs to keep handy

| Item | Path / URL |
| --- | --- |
| Landing page source | `landing/index.html`, `landing/styles.css`, `landing/app.js`, `landing/contact.js` |
| Landing images and app screenshots | `landing/assets/` |
| Privacy policy | `landing/privacy.html` → `https://vrtiq.com/privacy.html` |
| App at `/app/` | `npm run build:landing` → `landing/app/` (generated in CI) |
| Old service worker cleanup | `landing/sw.js`, `landing/registerSW.js` |
| App build for Render | `backend/dist/` (generate with `npm run build:render`) |
| Render API base | `https://vrtiq.onrender.com/api/v1` |
| Offline neural voice | `public/voice/`, `src/lib/neuralVoice.js`, `src/lib/kokoroWorker.js`, `src/lib/kokoro.web.js`, `src/lib/cues.js` |
| Low-power location patch | `patches/@capacitor-community+background-geolocation+1.3.2.patch` |
| Android package name | `com.vrtiq.app` (in `android/app/build.gradle` and `capacitor.config.ts`) |
| Android debug APK | `android/app/build/outputs/apk/debug/app-debug.apk` |
| Android release AAB | `android/app/build/outputs/bundle/release/app-release.aab` |
| Android SDK levels | compileSdk 36, targetSdk 36, minSdk 24 in `android/variables.gradle` |
| iOS bundle ID / version | `com.vrtiq.app`, `MARKETING_VERSION 1.0.0`, `CURRENT_PROJECT_VERSION 1` in `ios/App/App.xcodeproj/project.pbxproj` |
| iOS Xcode project | `ios/App/App.xcodeproj` |
| Store graphics | `store-assets/play-icon-512.png`, `store-assets/play-feature-graphic-1024x500.png`, `store-assets/app-icon-1024.png` |
| Play screenshots (1080×1920) | `store-assets/android/`: `screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` |
| App Store screenshots (1206×2622) | `store-assets/ios/`: `screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` |
| Store copy and ASO notes | `marketing/ASO.md` |

## 7. Known limits and remaining checks

- **Contact form email forwarding:** messages are saved for the super admin right away. Email forwarding to `ajmcallister27@gmail.com` turns on after you add `RESEND_API_KEY` in Render (see `TODO.md` section 1).
- **Offline voice:** the `/app/` PWA and local builds were tested with real Kokoro synthesis (Heart and Michael), including a new cue while offline after the first load. On the web app the first load needs a connection; native builds bundle the voice. The first load is ~89 MB. Test on physical phones before release.
- **Background timing:** native plugin options compile and unit tests cover the option choices and sample filtering, but the workspace has no Android emulator or iPhone. Real background and battery behavior must be tested on physical devices.
- **Android:** debug APK and unsigned release AAB are built from this repo; rebuild after the plugin patch. They were not installed or run on an emulator or device in this Linux workspace. Google Play target API 36 (required since 31 August 2026), the 12-tester / 14-day closed test for new personal accounts, background location declarations, the new Minimum Scope precise-location declaration, and the foreground service declaration were checked against Google Play help pages on 19 December 2026. Google can change its forms; follow the current prompts in Play Console and keep the privacy answers matching `landing/privacy.html` and the real build.
- **iPhone:** the project syncs and checks pass, and the target is set to iPhone only (`TARGETED_DEVICE_FAMILY = 1`). Xcode cannot run on Linux. Xcode 26 or later with the iOS 26 SDK is required for uploads until April 2027, when Xcode 27 / iOS 27 SDK becomes the minimum; the project's iOS 15.0 deployment target meets Apple's current minimum. The six App Store screenshots are 1206×2622 (the required iPhone Dynamic Island medium-display size, checked against Apple's App Store Connect help on 19 December 2026). The privacy manifest `ios/App/App/PrivacyInfo.xcprivacy` declares Other Usage Data and Device ID, matching the App Privacy answers. Build, TestFlight, and review require a Mac and a paid Apple account.
- **Store policies:** Google Play and Apple change forms and rules from time to time. Follow the current prompts in each console and make the privacy answers match `landing/privacy.html` and the real build.

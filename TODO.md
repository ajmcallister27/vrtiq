# vrtIQ To-Do List

These are the steps that need your accounts, a Mac, or a phone. Everything else is already built and deployed. Full step-by-step help, exact copy, and fixes for common errors are in `STORE_GUIDE.md` (sections 4 and 5 are written for a first app). Check off each box as you finish it.

## 1. Turn on contact form email forwarding

The contact form at `https://vrtiq.com/contact.html` already saves every message for you in the admin dashboard under **Contact messages**. To forward every message to `ajmcallister27@gmail.com`, connect an email service:

- [ ] Create a free Resend account at <https://resend.com> with `ajmcallister27@gmail.com`. (Resend is the email service that sends the forwarded form messages.)
- [ ] In Resend, open **API Keys** and create a key with sending access. Copy the key when it shows.
- [ ] In the Render dashboard, open the **vrtiq** service → **Environment** → add `RESEND_API_KEY` with your key. Save. Render redeploys the service.
  - `CONTACT_EMAIL_TO` already defaults to `ajmcallister27@gmail.com`. Add it only if you want a different inbox.
  - Optional: verify `vrtiq.com` in Resend → **Domains**, then set `CONTACT_EMAIL_FROM` to `vrtIQ <contact@vrtiq.com>` so the email comes from your domain. Until then, Resend's `onboarding@resend.dev` sender works for the account owner's email.
- [ ] Open <https://vrtiq.com/contact.html>, send a test message, then check:
  - [ ] The message shows in the email inbox for `ajmcallister27@gmail.com`.
  - [ ] The message shows in the admin dashboard at <https://vrtiq.com/app/admin/contact> (or <https://vrtiq.onrender.com/admin/contact>) on **Contact messages**. Sign in with the super admin account. Click **Mark read** after reading.
  - [ ] If the dashboard label says **Email forward failed**, open the message error text and check that `RESEND_API_KEY` is correct in Render.

## 2. Check `/app` and the offline voice after deploy

- [ ] Push to `master` and wait for the GitHub Pages workflow **Deploy landing page and app to Pages** to finish. It builds the app at `/app/` and publishes it with the landing page.
- [ ] Open <https://vrtiq.com> and check the **Open the app** buttons go to `https://vrtiq.com/app/` and the browser frame shows `vrtiq.com/app`.
- [ ] Open <https://vrtiq.com/app/>, then open `/app/manifest.webmanifest` and confirm `scope` and `start_url` are `/app/`. Old links like <https://vrtiq.com/admin> should redirect to `/app/admin`.
- [ ] In the app, open **Lift times → Settings → Voice cues**, then open **Voice settings**, and confirm **Heart** is selected under **Neural voices · offline & unlimited** (the default). Tap **Test voice**; it plays the cue shown in the preview. No API key or account is needed.
- [ ] After that first test, switch the phone to airplane mode, reopen the installed app, and test a cue again. It should still speak with Heart. Device voices remain as a manual backup.
- [ ] Keep the offline voice working: do not remove `public/voice/` from the build, and keep the `/app/` worker and its `vrtiq-voice-assets-v1` cache when editing the landing page cleanup scripts.
- [ ] Open <https://vrtiq.com> on a phone and check the current app screenshots (At a glance and the live board comparison), the desktop board in its browser frame, and the **Open the app** buttons. Check that the live wait cards load and the layout fits a narrow screen.

## 3. Test background lift timing and battery on a phone

- [ ] Rebuild and sync the native apps after pulling these changes, so `patch-package` applies the low-power location patch:

  ```bash
  npm ci
  npm run build:native
  npx cap sync
  ```

- [ ] On a real phone, allow location **Always** (background), start lift timing, then lock the screen or switch apps. Walk through a resort perimeter and a lift terminal (or mock a route) and confirm a wait is recorded when you come back online. On Android a foreground notification (**vrtIQ lift timing — Timing lift waits in the background. Tap to open.**) stays visible; on iPhone the location indicator stays visible.
- [ ] Check battery use over a normal session. Outside a resort the watcher should use slow, balanced checks (`60 s`, `50 m`) and pause when stationary on iPhone; near terminals it should switch to accurate `10 s` / `20 m` checks.
- [ ] Confirm battery saver under 20% pauses background voice cues, slows board/glance refresh, and queues wait reports until battery is back or you refresh in the app.
- [ ] Remember: the browser app at `vrtiq.com/app/` can record in the background only while the browser keeps the page alive. Full background timing needs the installed iPhone or Android app.

## 4. Android: build, test, and publish to Google Play

Full instructions, exact copy, video script, and fixes for error messages: `STORE_GUIDE.md` section 4. Do these steps in order. You need only **Node.js** and **Android Studio**. Do not install Java yourself; download Java 21 inside Android Studio (see 4.1), and the commands below call that folder directly. On Windows use **PowerShell** (not Git Bash) and `.\gradlew.bat` wherever the guide shows `./gradlew`. To open PowerShell in a folder, right-click the folder in File Explorer and click **Open in Terminal**. The Windows command blocks below use `$jdk` for the Java 21 folder (see 4.1). If a command such as `keytool`, `jarsigner`, or `adb` is not recognized in PowerShell, see `STORE_GUIDE.md` 4.12.

### 4.1 Install the tools and check them

- [ ] Install **Android Studio** from <https://developer.android.com/studio> with the default options. Open it once and finish the Setup Wizard.
- [ ] In Android Studio open **More Actions → SDK Manager** (or **Tools → SDK Manager**):
  - [ ] **SDK Platforms** tab: tick **Android 16.0 ("Baklava")**, API Level **36**.
  - [ ] **SDK Tools** tab: tick **Android SDK Build-Tools 36.0.0** (or newest 36.x), **Android SDK Platform-Tools**, and **Android SDK Command-line Tools (latest)**. On Windows tick **Google USB Driver** too. Click **Apply**.
- [ ] Install **Node.js 24 (LTS)** from <https://nodejs.org/en/download> (Node 24.22.1 is known to work; the project requires Node 24, not 22 or 26). Close and reopen the terminal, then run `node -v`; it must print `v24.` followed by a version.
- [ ] **Do not install Java separately.** Android Studio includes its own Java. This project needs **Java 21**. The newest Android Studio includes Java 25, which this project's Gradle (8.14.3) cannot run on, so download Java 21 inside Android Studio once: **File → Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK → Download JDK** → **Version: 21**, **Vendor: Eclipse Temurin** → click **Download**. Keep the default location (`C:\Users\YOURNAME\.jdks`). If the project is already open in Android Studio, pick the downloaded JDK 21 in **Gradle JDK** and click **Sync**. If you cannot see **Gradle JDK** until a project is open, open the `android` folder as in 4.2, then download and pick Java 21.
- [ ] On your Android phone: **Settings → About phone** → tap **Build number** 7 times (Samsung: **About phone → Software information → Build number**). Then **Settings → System → Developer options** → turn **USB debugging** on.
- [ ] Connect the phone by USB, unlock it, tick **Always allow from this computer**, and tap **Allow**. Set the phone's USB mode to **File transfer** if a notification asks.
- [ ] In the project folder, run `npm ci` (Windows PowerShell: `npm.cmd ci`). It installs packages and applies the background-location patch.
- [ ] **Check the Java 21 commands in PowerShell.** Open PowerShell in the project folder and paste all of these lines:

  ```powershell
  $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
  if (-not $jdks) { throw "JDK 21 not found in $HOME\.jdks. In Android Studio: Settings > Build, Execution, Deployment > Build Tools > Gradle > Gradle JDK > Download JDK, choose version 21, and click Download." }
  $jdk = ($jdks | Select-Object -First 1).FullName
  $env:JAVA_HOME = $jdk
  & "$jdk\bin\java.exe" -version
  ```

  The last line must show `21.` (for example `openjdk version "21.0.10"`). If PowerShell says JDK 21 was not found, open the **Location** shown in the Download JDK dialog (the default is `C:\Users\YOURNAME\.jdks`), find the Java 21 folder (it contains a `bin` folder), and set `$jdk` to that full path: `$jdk = "C:\Users\YOURNAME\.jdks\FOLDER-NAME"`, then `$env:JAVA_HOME = $jdk`. In a new PowerShell window, paste the first four lines again before you run `gradlew.bat`, `keytool`, or `jarsigner`. The Windows command blocks below include these lines, so you can paste each block as it is.

### 4.2 Build the test app and install it on your phone

- [ ] From the project folder run `npm ci`, `npm run build:native`, and `npx cap sync android`. In Windows PowerShell, use `npm.cmd ci`, `npm.cmd run build:native`, and `npx.cmd cap sync android`; these work even when PowerShell blocks `.ps1` scripts.

- [ ] In Android Studio click **Open**, select the **`android`** folder inside the project (not the repo root), and wait for Gradle sync to finish. This creates `android/local.properties` with your SDK path. If it offers to install missing SDK parts, accept. If sync fails with a Java version error, set **Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK** to the downloaded **21** JDK (`temurin-21...`) and click **Sync** again. (Or create `android/local.properties` with `sdk.dir=C:/Users/YOURNAME/AppData/Local/Android/Sdk` on Windows or `sdk.dir=/Users/YOURNAME/Library/Android/sdk` on macOS.)
- [ ] Build the debug APK. **Windows PowerShell:** from the project folder, paste all of these lines:

  ```powershell
  npm.cmd ci
  npm.cmd run build:native
  npx.cmd cap sync android
  $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
  if (-not $jdks) { throw "JDK 21 not found. Do the Java 21 download in step 4.1 first." }
  $jdk = ($jdks | Select-Object -First 1).FullName
  $env:JAVA_HOME = $jdk
  cd android
  .\gradlew.bat assembleDebug
  ```

  **macOS/Linux:** set `JAVA_HOME` to the JDK 21 you downloaded in 4.1, run `cd android`, then `./gradlew assembleDebug`. Wait 5–15 minutes on the first build. Confirm `BUILD SUCCESSFUL` and that `android/app/build/outputs/apk/debug/app-debug.apk` exists.
- [ ] Open PowerShell in the project folder (if you are still in the `android` folder from the last step, run `cd ..` first). **Windows PowerShell:**

  ```powershell
  $adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
  & $adb devices
  & $adb install -r android/app/build/outputs/apk/debug/app-debug.apk
  ```

  Check that your phone is listed with `device` at the end (not `unauthorized`). `adb install` must end with `Success`. If `adb` is not found, use the `platform-tools\adb.exe` path inside your SDK folder. (Or select your phone in Android Studio and click **Run ▶**.)
- [ ] Open **vrtIQ** on the phone and test:
  - [ ] First screen shows **"Let vrtIQ time lift waits for you."** and the **"Allow location all the time"** panel. Tap **Continue without location** and check the live board loads (needs internet on first load).
  - [ ] Check At a glance, **Lift times & controls**, the Lifts tab (open, on-hold, wind-hold, closed cards), snow cards, the mode picker, and Resorts comparison.
  - [ ] Clear app storage (**Settings → Apps → vrtIQ → Storage & cache → Clear storage**) and reopen. Tap **Turn on location all the time** → Android asks for location → tap **While using the app** → on the vRTIQ App info screen tap **Permissions → Location → Allow all the time** → Back to vrtIQ. Confirm Settings shows **"Background location is on. vrtIQ can time lifts while the app is closed."** If Settings does not open by itself, use **Lift times → Settings → Allow all the time** or set it in phone Settings.
  - [ ] On Android 13+, open phone **Settings → Apps → vrtIQ → Notifications → Allow notifications**. Also tap **Turn alerts on** in the app and allow notifications.
  - [ ] Lock the screen or press Home. The notification shade must show **"vrtIQ lift timing — Timing lift waits in the background. Tap to open."** and the status bar must show the location indicator.
  - [ ] Open **Lift times → Settings → Voice cues → Voice settings**. Tap **Test voice** with **Heart** and again with **Michael**. After it says the voice is ready, turn on airplane mode and tap **Test voice** again; it must speak offline.
  - [ ] With airplane mode on, reopen the app; At a glance must show **Offline · saved**.
  - [ ] Pin a lift with the star and test a pinned-lift alert. Turn on battery saver (under 20%) and confirm voice cues pause and refresh slows.

### 4.3 Create your upload key (once)

- [ ] Create the keystore outside the repo. **Windows PowerShell** (paste all lines):

  ```powershell
  New-Item -ItemType Directory -Force "$HOME\keys" | Out-Null
  $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
  if (-not $jdks) { throw "JDK 21 not found. Do the Java 21 download in step 4.1 first." }
  $jdk = ($jdks | Select-Object -First 1).FullName
  & "$jdk\bin\keytool.exe" -genkeypair -v -keystore "$HOME\keys\vrtiq-upload.jks" -alias vrtiq -keyalg RSA -keysize 2048 -validity 10000
  ```

  macOS/Linux: run `mkdir -p ~/keys`, then use `keytool` from the JDK 21 you downloaded in 4.1 (for example `"$JAVA_HOME/bin/keytool" -genkeypair -v -keystore ~/keys/vrtiq-upload.jks -alias vrtiq -keyalg RSA -keysize 2048 -validity 10000`).

  Answer the prompts: choose a strong keystore password and re-enter it; type your name; enter your details or press Enter to accept `Unknown` for organization, city, and state/province; type your two-letter country code (for example `US`); type `yes` to confirm; at **Enter key password for &lt;vrtiq&gt;** press **Enter** to use the same password.
- [ ] Back up `vrtiq-upload.jks` and both passwords in two safe places outside the repository. Never commit or share them. If you lose the upload key, you must ask Google Play to reset it.
- [ ] Create or edit `~/.gradle/gradle.properties` (Windows: `C:\Users\YOURNAME\.gradle\gradle.properties`; macOS/Linux: `~/.gradle/gradle.properties` — **not** in the repo). In Windows PowerShell run `New-Item -ItemType Directory -Force "$HOME\.gradle" | Out-Null` and `notepad "$HOME\.gradle\gradle.properties"`. Paste:

  ```properties
  VRTIQ_ANDROID_KEYSTORE=C:/Users/YOURNAME/keys/vrtiq-upload.jks
  VRTIQ_ANDROID_KEYSTORE_PASSWORD=your-keystore-password
  VRTIQ_ANDROID_KEY_ALIAS=vrtiq
  VRTIQ_ANDROID_KEY_PASSWORD=your-key-password
  ```

  On macOS/Linux the path is `/Users/YOURNAME/keys/vrtiq-upload.jks` (or `/home/YOURNAME/...`). Use forward slashes on Windows; do not add quotes. Save.

### 4.4 Build the signed release bundle

- [ ] Check `android/app/build.gradle`: `versionCode 1`, `versionName "1.0.0"` for the first release. Every future bundle uploaded to Google Play must use a higher `versionCode`.
- [ ] **Windows PowerShell:** from the project folder, paste all of these lines:

  ```powershell
  npm.cmd run build:native
  npx.cmd cap sync android
  $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
  if (-not $jdks) { throw "JDK 21 not found. Do the Java 21 download in step 4.1 first." }
  $jdk = ($jdks | Select-Object -First 1).FullName
  $env:JAVA_HOME = $jdk
  cd android
  .\gradlew.bat bundleRelease
  ```

  **macOS/Linux:** run `npm run build:native`, `npx cap sync android`, `cd android`, then `./gradlew bundleRelease` with `JAVA_HOME` set to the JDK 21 from 4.1.
- [ ] Confirm `android/app/build/outputs/bundle/release/app-release.aab` exists. From the `android` folder, run the check. **Windows PowerShell:**

  ```powershell
  $jdks = Get-ChildItem "$HOME\.jdks" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(^|[-_])21([._-]|$)' }
  if (-not $jdks) { throw "JDK 21 not found. Do the Java 21 download in step 4.1 first." }
  $jdk = ($jdks | Select-Object -First 1).FullName
  $env:JAVA_HOME = $jdk
  & "$jdk\bin\jarsigner.exe" -verify app/build/outputs/bundle/release/app-release.aab
  ```

  **macOS/Linux:** `"$JAVA_HOME/bin/jarsigner" -verify app/build/outputs/bundle/release/app-release.aab`. It must print **`jar verified.`** If it is unsigned, fix `~/.gradle/gradle.properties` and rebuild (see `STORE_GUIDE.md` 4.12).

### 4.5 Create your Google Play Console account (once)

- [ ] Go to <https://play.google.com/console>, sign in with the Google Account that will own the app, and turn on 2-Step Verification.
- [ ] Click **Get started** and choose **Personal** (simplest; your legal name and address; new personal accounts need the 12-tester closed test in 4.10) or **Organization** (needs a D-U-N-S number and legal entity details; no 12-tester rule). Do not use a temporary email.
- [ ] Pay the one-time **US$25** fee, complete identity verification, and wait for the verification email. Accept the Developer Program Policies.

### 4.6 Create the app in Play Console

- [ ] Go to <https://play.google.com/console> → **Create app** (or **All apps → Create app**). Enter:
  - [ ] **App name:** `vrtIQ — Lift Wait Times`
  - [ ] **Package name** (if shown): `com.vrtiq.app` — must match the app bundle; if it is taken by another account, stop and change the app ID in the project before uploading.
  - [ ] **Default language:** English (United States)
  - [ ] **App or game:** App
  - [ ] **Free or paid:** Free
  - [ ] **Contact email:** `ajmcallister27@gmail.com`
  - [ ] Tick the **Developer Program Policies** and **US export laws** declarations; accept **Play App Signing Terms of Service** if shown.
- [ ] Click **Create app**.

### 4.7 Fill **App content**

Open **Monitor and improve → App content** (some accounts show **Policy and programmes → App content**; the Dashboard checklist also links it). Answer each section and save:

- [ ] **Privacy policy:** `https://vrtiq.com/privacy.html`
- [ ] **App access:** **All functionality in this app is available without special access.** (No public login. The staff admin page is separate; add staff test credentials only if Google asks.)
- [ ] **Ads:** **No, my app does not contain ads.**
- [ ] **Content ratings:** enter `ajmcallister27@gmail.com`; category **Utility, productivity, communication, or other** (or closest non-game category); answer **No** to every content question. Expected result: rating for everyone (ESRB Everyone / PEGI 3). Save and submit.
- [ ] **Target audience and content:** tick **13–17** and **18 and over** only. Do **not** tick any age under 13. Answer **No** to "designed for children".
- [ ] **Data safety** — click **Start** and answer:
  - [ ] Collects or shares required data types? **Yes**
  - [ ] Encrypted in transit? **Yes**
  - [ ] Way for users to request data deletion? **No** (no account; no identifier links data to a person)
  - [ ] Data types: tick **App activity → Other actions** and **Device or other IDs**. Tick no other data type, including **Location**.
    - [ ] **App activity → Other actions** (anonymous wait reports: lift ID, time, wait seconds, source, offline flag; chair motion moving/stopped, source, duration; app state: resort/lift ID and mode): **Collected Yes**, **Shared No**, **Processed ephemerally No**, **Required**, purposes **App functionality** and **Analytics**.
    - [ ] **Device or other IDs** (random app key; server keeps only a daily rotating hash): **Collected Yes**, **Shared No**, **Processed ephemerally No**, **Required**, purposes **App functionality** and **Analytics**.
    - [ ] Do not select Location (raw GPS, barometer, and altitude stay on the phone), Contacts, Personal info, Financial info, Health, Messages, Photos, Audio, Files, Calendar, App interactions, Search history, Installed apps, Web browsing, Crash logs, Diagnostics, or Other app performance data.
  - [ ] Review and submit.
- [ ] **Advertising ID** (if shown): **No, my app does not use an advertising ID.**
- [ ] **If a permission declaration is not shown yet:** Google Play sometimes shows the **Location permissions** and **Foreground service permissions** forms only after a bundle with those permissions is uploaded. Finish the other App content sections now, upload the bundle to Internal testing in 4.9, then return to App content and complete these declarations before Closed testing or Production.
- [ ] **Sensitive app permissions → Location permissions:**
  - [ ] Background location: select the background option; use the feature "automatic lift wait timing at lift terminals" (choose **Geofencing** or the closest use case). Paste the background-location text from `STORE_GUIDE.md` 4.7.
  - [ ] Record the Android video using the 8-step script in `STORE_GUIDE.md` 4.7 (clear app storage first; show first-run disclosure, **Turn on location all the time**, **While using the app**, **Permissions → Location → Allow all the time**, Settings status, lock screen and the **vrtIQ lift timing** notification; show resort/lift detection if you are at a resort or simulate a route in an Android emulator/mock-location app). Length ≤30 seconds recommended.
  - [ ] Upload the video to YouTube as **Unlisted** (not Private) or Google Drive with "Anyone with the link", and paste the link into the declaration.
  - [ ] Precise location (Minimum Scope) declaration (shown in Play Console from December 2026; mandatory 27 January 2027): complete it with the precise-location text from `STORE_GUIDE.md` 4.7.
  - [ ] **Foreground service permissions → Location:** paste the description, deferred impact, and interrupted impact text from `STORE_GUIDE.md` 4.7; choose **Geofencing** (or closest); paste the same video link.
  - [ ] If App content shows a **Notifications** section: explain notifications are optional local pinned-lift and next-lift alerts turned on by the rider; the ongoing **vrtIQ lift timing** notification belongs to the location foreground service.
- [ ] Answer **No / Not applicable** to all other App content sections (Government apps, Financial features, Health apps, News apps). Make sure the Dashboard shows no **Action required** items.

### 4.8 Fill the store listing and store settings

- [ ] Open **Grow users → Store presence → Main store listing** (some accounts: **Store listings → Default store listing**).
- [ ] **App name:** `vrtIQ — Lift Wait Times`
- [ ] **Short description:** `Live lift waits, forecasts, and snow for Alpental & Snoqualmie West.` (68 characters; no "Free", "Best", "#1", or "Download now").
- [ ] **Full description:** copy the exact Play description text from `STORE_GUIDE.md` 4.8 (the same text is in `marketing/ASO.md` under **Google Play → Full description**). Do not retype or shorten it.
- [ ] **App icon:** `store-assets/play-icon-512.png` (512×512 PNG).
- [ ] **Feature graphic:** `store-assets/play-feature-graphic-1024x500.png` (1024×500 PNG).
- [ ] **Phone screenshots:** upload all six from `store-assets/android/` in order: `screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` (1080×1920 each; each has a visible sample-data label).
- [ ] Leave tablet/Chromebook/XR screenshots and app preview video empty. If Play asks whether assets were AI-generated, answer truthfully (current icons and screenshots are original artwork/app captures).
- [ ] Save.
- [ ] Open **Grow users → Store presence → Store settings**: category **Sports** (app type Application); contact email `ajmcallister27@gmail.com`; website `https://vrtiq.com`. Save.

### 4.9 Test through Google Play (internal testing)

- [ ] Uninstall the debug app first: **Windows PowerShell:** `& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" uninstall com.vrtiq.app`. On macOS/Linux: `adb uninstall com.vrtiq.app`. (Or uninstall vrtIQ in phone Settings.) The Play build and debug build have different signatures.
- [ ] Go to **Test and release → Testing → Internal testing** → **Create new release**. (If greyed out, finish Dashboard setup tasks.)
- [ ] Upload `android/app/build/outputs/bundle/release/app-release.aab`. On the first upload, keep the recommended **Let Google manage and protect your app signing key** option and continue.
- [ ] Keep the release name, add release notes (for example `First test release of vrtIQ.`), then **Next → Save → Review release → Start rollout to Internal testing**.
- [ ] Open **App content** again. If **Sensitive app permissions → Location permissions** or **Foreground service permissions** did not appear before the upload, complete the background location, precise location (Minimum Scope), and foreground service declarations now using `STORE_GUIDE.md` 4.7, including the unlisted Android video link. Check **Policy status** for any new item.
- [ ] Open the **Testers** tab → **Create email list** → add `ajmcallister27@gmail.com` (and others) → save and tick the list → **Save changes**.
- [ ] Copy the **Join the test** link, open it on your phone with that Google Account, accept, and install vrtIQ from Google Play.
- [ ] Run the 4.2 test list on the Play-installed app: live data, **Allow all the time**, **vrtIQ lift timing** notification while locked, voice cues online/offline, offline board, alerts. Fix bugs with a new `versionCode` and upload again if needed.

### 4.10 Closed testing and production access (new personal accounts)

Skip to 4.11 if your Play Console account is an Organization, or a personal account created before 14 November 2023.

- [ ] Recruit at least 14 testers with Android phones and Google Accounts (Google requires at least 12 testers opted in continuously for 14 days; spares cover dropouts). Ask them to keep the app installed and opted in for the full 14 days.
- [ ] Go to **Test and release → Testing → Closed testing**. Select the initial closed track (**Manage track**) or create one (for example `Closed test 1`).
- [ ] On the **Testers** tab, add an email list with all tester Google Accounts and save it to the track.
- [ ] On the **Releases** tab, click **Create new release**. Add the same signed bundle with **Add from library** (or **Promote release** if shown). If you built a new bundle, raise `versionCode` first and upload the new AAB.
- [ ] Add release notes (ask testers to test live waits, At a glance, location timing, voice cues, offline mode, pinned lifts, and alerts; send feedback to `ajmcallister27@gmail.com`), then **Next → Save → Review release → Start rollout to Closed testing**.
- [ ] Send testers the **Join the test** link. Each tester must open it signed in to their added Google Account, tap **Become a tester / Accept invitation**, and install vrtIQ from the Google Play link with that same account.
- [ ] Check the opted-in tester count on the Closed testing page during the 14 days. If it drops below 12, you must again have 12+ testers opted in for 14 continuous days (a tester who opts out and back in restarts their 14 days). Keep notes on feedback received and bugs fixed.
- [ ] After 12+ testers have been opted in continuously for 14 days, open the app **Dashboard** and click **Apply for production**. Answer the three sections truthfully: about your closed test, about your app (target audience: skiers/snowboarders at Alpental and Summit at Snoqualmie-West, ages 13+; value: free live waits, forecasts, snow, next reachable lift, offline board, offline voice cues; first-year install estimate e.g. 0–1,000), and about production readiness. Click **Apply**.
- [ ] Wait for Google's email (usually 7 days or less). Keep the closed test running until approved. If asked for more testing, continue the test and reapply with the requested details.

### 4.11 Publish to production

- [ ] Go to **Test and release → Production → Countries/regions** → **Add countries/regions** → select **United States** (add more later if wanted) → save.
- [ ] Go to **Releases** → **Create new release** (promote the closed-test release if offered, or add the signed bundle; if you upload a new bundle, raise `versionCode` first).
- [ ] Add release notes, then **Next → Save → Review release**. Check there are no errors (listing, App content, countries, signed bundle, target API 36).
- [ ] Click **Start rollout to Production** and confirm.
- [ ] Wait for Google's review (several days; up to 7 days or longer; can be longer for location declarations). If rejected or asked questions, fix the issue, reply, and resubmit.
- [ ] When live, open `https://play.google.com/store/apps/details?id=com.vrtiq.app` or search Google Play for **vrtIQ**, install the public build, and run the test list once more.
- [ ] Before each future release: raise `versionCode` and `versionName` in `android/app/build.gradle`, then repeat the build and verify commands in 4.4 (on Windows, use the PowerShell blocks). Upload the new `app-release.aab` to Production, add release notes, roll out.

## 5. iPhone: build, test, and publish to the App Store

Full instructions, exact copy, review notes, and fixes for error messages: `STORE_GUIDE.md` section 5. You need a Mac and a paid Apple Developer Program account.

### 5.1 Install and enroll (once)

- [ ] On a Mac with the newest macOS that supports it, install **Xcode** from the Mac App Store (Xcode 26 or later is required now; install the newest version, Xcode 27 if offered). Open Xcode once and click **Install** for additional components. Check **Xcode → About Xcode** shows 26 or later.
- [ ] In Xcode open **Settings… → Accounts → + → Apple ID** and sign in with your Apple Account (two-factor authentication must be on).
- [ ] Install **Node.js 24 (LTS)** from <https://nodejs.org/en/download> (Node 24.22.1 is known to work). In Terminal run `node -v`; it must print `v24.` followed by a version. Close and reopen Terminal after installing.
- [ ] Join the **Apple Developer Program** at <https://developer.apple.com/programs/enroll/> (or the Apple Developer app → Account → Enroll Now). Choose **Individual / Sole proprietor** (simplest; your legal name is shown as the seller; no aliases; legal address and no P.O. boxes) or **Organization** (needs legal entity and D-U-N-S number). Pay the **US$99/year** fee and wait for approval (often 24–48 hours, can take longer).
- [ ] Sign in at <https://appstoreconnect.apple.com> and accept pending agreements. Open **Business → Agreements, Tax, and Banking** and accept any waiting agreement. Because vrtIQ is free with no in-app purchases, you do **not** need the Paid Applications Agreement, tax forms, or bank details.
- [ ] Connect a real iPhone by USB, unlock it, tap **Trust This Computer**, and enable **Developer Mode** when Xcode asks (iPhone **Settings → Privacy & Security → Developer Mode → On → Restart**; the switch appears after connecting to Xcode once).

### 5.2 Build and run on your iPhone

- [ ] In Terminal, from the project folder run:

  ```bash
  npm ci
  npm run build:native
  npx cap sync ios
  npx cap open ios
  ```

  This opens `ios/App/App.xcodeproj` in Xcode. Wait for Swift packages to finish resolving. Do not run CocoaPods; the project uses Swift Package Manager.
- [ ] In Xcode click the blue **App** project icon → **TARGETS: App** → **Signing & Capabilities**. Tick **Automatically manage signing**. Choose your **Team** (the paid Developer Program team, not "(Personal Team)"). Confirm **Bundle Identifier** is `com.vrtiq.app`; if Xcode says it is not available, change it to a unique ID you own (for example `com.yourname.vrtiq`) and use that same ID everywhere. Do not add capabilities.
- [ ] In Xcode's top destination menu select **your iPhone's name** (not a simulator), then click **Run ▶**. First build takes several minutes. If iPhone says **Untrusted Developer**, trust the developer in **Settings → General → VPN & Device Management**.
- [ ] Open vrtIQ on the iPhone and test:
  - [ ] First screen shows **"Let vrtIQ time lift waits for you."** Tap **Continue without location** and check the board loads.
  - [ ] Check At a glance, **Lift times & controls**, Lifts (open, holds, closed), snow cards, mode picker, Resorts.
  - [ ] Tap **Turn on location all the time** (or use **Lift times → Settings → Location settings → Allow all the time**). On the iOS prompt tap **Allow While Using App**; when iOS asks again or in **Settings → Privacy & Security → Location Services → vrtIQ**, choose **Change to Always Allow / Always**. Confirm Settings shows **"Background location is on. vrtIQ can time lifts while the app is closed."**
  - [ ] Tap **Turn alerts on** and allow notifications; check **Settings → Notifications → vrtIQ** if no prompt appears. On a real chair, allow Motion & Fitness if asked.
  - [ ] Open **Lift times → Settings → Voice cues → Voice settings**. Test **Heart** and **Michael** with **Test voice**. After it says ready, turn on airplane mode and test again; it must speak offline.
  - [ ] With airplane mode on, reopen the app; At a glance must show **Offline · saved**.
  - [ ] Turn on location, lock the screen, and test near a resort/lift terminal. The location indicator stays visible, waits sync, and battery use is reasonable. Pin a lift with the star and test a pinned-lift alert. If you cannot visit a resort, use a simulated location in the iOS Simulator (**Features → Location → Custom Location**), but the Simulator cannot test real background behavior, barometer input, or battery use; test on a real iPhone before release.

### 5.3 Create the app record in App Store Connect

- [ ] Go to <https://appstoreconnect.apple.com> → **Apps** → **+** → **New App**.
- [ ] Fill: **Platforms** iOS only; **Name** `vrtIQ: Lift Wait Times` (or a close name if taken); **Primary Language** English (U.S.); **Bundle ID** `com.vrtiq.app` (if missing, run the app once from Xcode with your paid Team selected to register the App ID, or add an explicit App ID `com.vrtiq.app` in the Apple Developer portal); **SKU** `vrtiq-ios-001`; **User Access** Full Access. Click **Create**.
- [ ] Open **General → App Information**:
  - [ ] **Subtitle:** `Alpental + Snoqualmie waits`
  - [ ] **Primary Category:** Sports; **Secondary Category:** Weather (optional)
  - [ ] **Content Rights:** Yes (shows public weather/snow data and factual resort/lift names; uses no resort logos, trail maps, photos, or videos)
  - [ ] **Age Rating:** Set Up Age Ratings → leave in-app controls/capabilities None; answer **No / None** to every content category; **Shared Location: No**; **Dating and Relationships: No**; **Unrestricted Web Access: No**. Result must be **4+**. Save.
- [ ] Open **General → App Privacy** → **Get Started**:
  - [ ] Collects data? **Yes**
  - [ ] Data types: tick **Usage Data → Other Usage Data** and **Identifiers → Device ID**. (Do not tick Location, User ID, Diagnostics, Contacts, Contact Info, Health & Fitness, Purchases, Browsing/Search History, or other types.)
  - [ ] Other Usage Data: **Collected Yes**, **Linked to identity No**, **Used for tracking No**, purposes **App Functionality** and **Analytics**.
  - [ ] Device ID (the random app key; server keeps only a daily hash): **Collected Yes**, **Linked to identity No**, **Used for tracking No**, purposes **App Functionality** and **Analytics**.
  - [ ] **Privacy Policy URL:** `https://vrtiq.com/privacy.html`. Save/Publish. (`ios/App/App/PrivacyInfo.xcprivacy` already declares these same two data types.)
- [ ] Open **General → Pricing and Availability**: Price **Free**; Availability **United States** only (remove "All countries or regions" if selected). Save.

### 5.4 Fill the 1.0.0 version page

- [ ] Open **iOS App → 1.0.0 Prepare for Submission**.
- [ ] **App Previews and Screenshots** → choose the **iPhone with Dynamic Island (medium display)** slot (the required iPhone size; 6.3-inch, 1206×2622 or 1179×2556). Upload all six from `store-assets/ios/` in order: `screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` (1206×2622; each has a visible sample-data label). Leave other size slots empty. No iPad screenshots are needed because the project is set to iPhone only (`TARGETED_DEVICE_FAMILY = 1`).
- [ ] **Promotional Text:** copy the exact text from `STORE_GUIDE.md` 5.5.
- [ ] **Description:** copy the exact Apple description text from `STORE_GUIDE.md` 5.5 (or `marketing/ASO.md` → **Apple App Store → Description**). Do not retype or use the Play text.
- [ ] **Keywords:** `alpental,snoqualmie,summit,ski,snowboard,snow,forecast,lines,west,pnw,pass`
- [ ] **Support URL:** `https://vrtiq.com/contact.html`; **Marketing URL:** `https://vrtiq.com`
- [ ] **Version:** `1.0.0`; **Copyright:** `2026 YOUR LEGAL NAME` (use the legal name on your Apple Developer account)
- [ ] **App Review Information:** leave **Sign-in required** unticked; enter your first name, last name, phone, and `ajmcallister27@gmail.com`; paste the exact review notes from `STORE_GUIDE.md` 5.5. If you have a short demo video of the location prompts, add an unlisted link in Notes.
- [ ] **Version Release:** choose **Manually release this version**. Save.

### 5.5 Archive, upload, and test with TestFlight

- [ ] In Xcode select **App** project → target **App** → **General** → **Identity**: **Version** `1.0.0`, **Build** `1`. (Every upload needs a new, higher Build number.)
- [ ] Select **Any iOS Device (arm64)** (or **Any iOS Device**) in the destination menu, then click **Product → Archive**.
- [ ] In Organizer click **Distribute App → App Store Connect → Upload → Next**; keep defaults; **Next**; review signing; **Upload**. Wait for **Upload Successful**.
- [ ] In App Store Connect → app → **TestFlight**, wait for Build `1` to finish **Processing** (10–60 minutes). If asked about export compliance, answer that the app uses only standard HTTPS exempt encryption (`ITSAppUsesNonExemptEncryption = false` is already in `Info.plist`).
- [ ] In **TestFlight** → under **Internal Testing** click **+**, name the group (for example `VrtIQ Testers`), enable automatic distribution if offered, add yourself as a tester, and add Build `1`.
- [ ] On your iPhone install **TestFlight** from the App Store, sign in with the same Apple Account, accept the invite or redeem code, install vrtIQ, and run the full 5.2 test list on the TestFlight build (board, location While Using → Always, At a glance, voice cues online/offline, offline board, alerts, screen-locked tracking, battery).
- [ ] If you fix bugs: `npm run build:native`, `npx cap sync ios`, raise **Build** to `2` in Xcode, archive and upload again, and select the new build on the 1.0.0 page.

### 5.6 Submit and release

- [ ] On **iOS App → 1.0.0**, confirm the screenshots, description, keywords, support URL, copyright, Build `1` (or newer) selected, App Privacy, App Information, and free US availability are complete.
- [ ] Click **Add for Review**, then **Submit to App Review**. Answer export compliance if asked (standard HTTPS only). Confirm.
- [ ] Watch your email and App Store Connect (Waiting for Review → In Review → Pending Developer Release / Ready for Sale / Rejected). Review usually takes 24–48 hours or a few days.
- [ ] If rejected, fix the issue named in Resolution Center, reply with what you changed, and resubmit (upload a new build with a higher Build number if code changed). Use the background-location review notes from `STORE_GUIDE.md` 5.5 and add a demo video link if Apple asks.
- [ ] When approved, click **Release This Version** on the version page (because you chose manual release). Check the App Store listing on your iPhone, install the public app, and run the test list once more.
- [ ] Before each future upload: raise **Build** (`CURRENT_PROJECT_VERSION`) in Xcode; raise **Version** (`MARKETING_VERSION`) for a new public version such as `1.0.1`; run `npm run build:native` and `npx cap sync ios`; archive, upload, add **What's New in This Version**, and submit. Replace store screenshots when the UI changes, and keep the sample-data label on seeded captures.

## 6. Final checks after launch

- [ ] Open `https://vrtiq.com`, `https://vrtiq.com/app/`, `https://vrtiq.com/privacy.html`, and `https://vrtiq.com/contact.html` on a phone.
- [ ] Send a contact form message and confirm it shows in the admin dashboard and arrives at `ajmcallister27@gmail.com`.
- [ ] Test an offline neural voice cue in the app, both online and in airplane mode.
- [ ] Install the public Google Play build and the public App Store build on real phones; check the store listings show the six labeled screenshots and the correct privacy policy link.
- [ ] Add the Google Play and App Store links to the landing page and social bios after both are live.
- [ ] Keep `RESEND_API_KEY` and `JWT_SECRET` only in server environment variables. Never commit keys or send them in chat. Never commit the Android keystore or its passwords.

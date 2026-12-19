# vrtIQ To-Do List

These are the steps that need your accounts, a Mac, or a phone. Everything else is already built and deployed. Full details are in `STORE_GUIDE.md`. Check off each box as you finish it.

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

- [ ] On a real phone, allow location **Always** (background), start lift timing, then lock the screen or switch apps. Walk through a resort perimeter and a lift terminal (or mock a route) and confirm a wait is recorded when you come back online. On Android a foreground notification stays visible; on iPhone the location indicator stays visible.
- [ ] Check battery use over a normal session. Outside a resort the watcher should use slow, balanced checks (`60 s`, `50 m`) and pause when stationary on iPhone; near terminals it should switch to accurate `10 s` / `20 m` checks.
- [ ] Confirm battery saver under 20% pauses background voice cues, slows board/glance refresh, and queues wait reports until battery is back or you refresh in the app.
- [ ] Remember: the browser app at `vrtiq.com/app/` can record in the background only while the browser keeps the page alive. Full background timing needs the installed iPhone or Android app.

## 4. Android: test and publish to Google Play

- [ ] Create your upload key. Keep the keystore file and passwords backed up outside the repo:

  ```bash
  keytool -genkeypair -v \
    -keystore vrtiq-upload.jks \
    -alias vrtiq \
    -keyalg RSA -keysize 2048 -validity 10000
  ```

- [ ] Set the signing values in your shell or `~/.gradle/gradle.properties`:

  ```properties
  VRTIQ_ANDROID_KEYSTORE=/absolute/path/to/vrtiq-upload.jks
  VRTIQ_ANDROID_KEYSTORE_PASSWORD=your-store-password
  VRTIQ_ANDROID_KEY_ALIAS=vrtiq
  VRTIQ_ANDROID_KEY_PASSWORD=your-key-password
  ```

- [ ] Build and verify the signed release bundle:

  ```bash
  cd android
  ./gradlew bundleRelease
  jarsigner -verify app/build/outputs/bundle/release/app-release.aab
  ```

- [ ] Test on a real Android phone: turn on USB debugging, run `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`, open vrtIQ, and test live data, location permission, voice cues, offline mode, pinned lifts, and At a glance.
- [ ] Create a Google Play Console account at <https://play.google.com/console> (one-time US$25 fee, identity verification).
- [ ] Create the app: name `vrtIQ — Ski Lift Wait Times` (or `vrtIQ`), English (United States), **App**, **Free**.
- [ ] Fill **App content**:
  - [ ] Privacy policy URL: `https://vrtiq.com/privacy.html`.
  - [ ] App access: "All functionality is available without special access." The public app has no login.
  - [ ] Ads: "No, my app does not contain ads."
  - [ ] Content rating questionnaire and target audience (13+ or 18+; not for children under 13).
  - [ ] Data safety answers that match `landing/privacy.html` (no account; raw location and sensor data stay on the phone; voice cues are made on the device; anonymous wait reports and daily rotating app key).
  - [ ] Background location declaration with the explanation from `STORE_GUIDE.md` section 3, plus a short video of the permission prompt, background recording, and use on a device. Also complete the foreground-service location declaration.
  - [ ] Notifications declaration (pinned-lift alerts).
- [ ] Fill the **Store listing**:
  - [ ] Short description: `Live ski lift waits, snow, and the best next lift before you drop in.`
  - [ ] Full description based on the landing copy.
  - [ ] App icon: `store-assets/play-icon-512.png`.
  - [ ] Feature graphic: `store-assets/play-feature-graphic-1024x500.png`.
  - [ ] Phone screenshots: `store-assets/android/screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` (1080×1920; each has a visible sample-data label).
  - [ ] Category **Sports** (or Weather); contact email `ajmcallister27@gmail.com`; support page `https://vrtiq.com/contact.html`; website `https://vrtiq.com`; privacy policy `https://vrtiq.com/privacy.html`.
- [ ] Upload the signed AAB to **Testing → Internal testing**, add your email, install from the Play link, and test on a real device.
- [ ] For a new personal developer account, run the required closed test with testers for 14 days (check the current tester count in Play Console).
- [ ] Apply for production, create a release, add release notes, roll out, and send for review. Answer any background-location questions with the video and privacy policy.
- [ ] Before each future release: bump `versionCode` and `versionName` in `android/app/build.gradle`, then rebuild and sign.

## 5. iPhone: build and publish to the App Store

- [ ] Use a Mac with Xcode (App Store), open Xcode once, install the iOS platform components, and install Node 24.22.1.
- [ ] Run:

  ```bash
  npm ci
  npm run build:native
  npx cap sync ios
  npx cap open ios
  ```

- [ ] In Xcode, select the **App** project → **Signing & Capabilities** → set **Team** to your Apple Developer team. Confirm bundle ID `com.vrtiq.app`.
- [ ] Test on an iPhone simulator, then on a real iPhone: location (While Using and Always), live board, At a glance, voice cues, offline mode, and chair-motion detection.
- [ ] Join the Apple Developer Program at <https://developer.apple.com/programs/> (US$99 per year) and complete agreements, tax, and banking in App Store Connect.
- [ ] Create the app record in App Store Connect → Apps → **+** → New App: iOS, `vrtIQ` (or `vrtIQ — Lift Wait Times`), English (U.S.), bundle ID `com.vrtiq.app`, SKU `vrtiq-ios-001`.
- [ ] In Xcode, choose **Any iOS Device (arm64)** → **Product → Archive** → **Distribute App → App Store Connect → Upload**.
- [ ] In App Store Connect → TestFlight, add yourself as an internal tester, install through TestFlight, and run the same checks as above.
- [ ] Fill the app record:
  - [ ] Privacy policy URL: `https://vrtiq.com/privacy.html`; category Sports; age rating questionnaire.
  - [ ] App Privacy answers that match the policy (no location or raw sensor data collected; anonymous usage reports if declared are not linked to the user and not used for tracking).
  - [ ] Screenshots: `store-assets/ios/screenshot-1-board.png`, `screenshot-2-forecast.png`, `screenshot-3-next-lift.png`, `screenshot-4-snow.png`, `screenshot-5-voice.png`, `screenshot-6-offline.png` (1320×2868; each has a visible sample-data label).
  - [ ] Subtitle `Skip the lift line`; description based on the landing copy; keywords `ski, lift, wait time, snow, snowboard, resort, line, forecast`.
  - [ ] Support URL: `https://vrtiq.com/contact.html`; support email: `ajmcallister27@gmail.com`.
  - [ ] Review notes explaining background location and that no login is needed.
- [ ] Select the processed build, answer export compliance (already marked exempt for standard HTTPS), and **Submit for review**.
- [ ] Before each future upload: increase **Build** (`CFBundleVersion`) in Xcode.

## 6. Final checks after launch

- [ ] Open `https://vrtiq.com`, `https://vrtiq.com/app/`, `https://vrtiq.com/privacy.html`, and `https://vrtiq.com/contact.html` on a phone.
- [ ] Send a contact form message and confirm it shows in the admin dashboard and arrives at `ajmcallister27@gmail.com`.
- [ ] Test an offline neural voice cue in the app, both online and in airplane mode.
- [ ] Keep `RESEND_API_KEY` and `JWT_SECRET` only in server environment variables. Never commit keys or send them in chat.

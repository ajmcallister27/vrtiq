import { test, expect } from '@playwright/test';

// The neural voice preloads on app open. Most tests do not exercise it and
// should not download 116 MB of voice assets, so they run as a browser with
// no Worker support. The voice settings test uses the real worker and model.
function blockNeuralVoicePreload() {
  Object.defineProperty(window, 'Worker', { value: undefined, configurable: true });
}

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith('voice settings')) return;
  if (testInfo.title.includes('lift times controls')) {
    // This test checks the neural voice options, but does not load the model.
    await page.route('**/voice/**', (route) => route.abort());
    return;
  }
  await page.addInitScript(blockNeuralVoicePreload);
});

async function signIn(page, email, password) {
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
}

// Direct API calls in these tests need a first-party app session token or an
// issued API key, because data and ingest routes are closed to the public.
async function appAccess(page) {
  const origin = 'http://127.0.0.1:3100';
  const response = await page.request.post('/api/v1/app/session', { headers: { Origin: origin } });
  expect(response.status()).toBe(200);
  const data = await response.json();
  return { Origin: origin, 'X-Vrtiq-App-Token': data.token };
}

test('at a glance home and public board: onboarding, snow data on predictions, goals, pins, offline cache, footer admin link, and clean copy', async ({ page, context }) => {
  const presenceResponse = page.waitForResponse((response) => response.url().includes('/api/v1/app/presence') && response.request().method() === 'POST');
  await page.goto('/');
  expect((await presenceResponse).status()).toBe(200);
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_visitor_key'))).toBeTruthy();

  // The app opens straight to At a glance. First visit asks for location and
  // explains the all-the-time background option.
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await expect(page.getByTestId('background-location-prompt')).toContainText('Allow location all the time');
  await expect(page.getByTestId('background-location-prompt')).toContainText('only share location while the app is open');
  await expect(page.getByTestId('onboarding-enable')).toBeVisible();
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('privacy-modal')).toHaveCount(0);
  await expect(page.getByTestId('glance-recommendation')).toBeVisible();
  await expect(page.getByTestId('glance-recommendation-lift')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alpental');
  // At a glance is only the big best lift, pinned lifts, the clock, and one
  // large link to Lift times. All the extra controls live on Lift times.
  await expect(page.getByTestId('glance-controls-link')).toBeVisible();
  await expect(page.getByTestId('glance-alerts-toggle')).toBeVisible();
  await expect(page.getByTestId('glance-alerts-toggle')).toContainText('Turn alerts on');
  await expect(page.getByTestId('home-resort-select')).toHaveCount(0);
  await expect(page.getByTestId('controls-voice-card')).toHaveCount(0);
  await expect(page.getByTestId('controls-notifications-card')).toHaveCount(0);
  await expect(page.getByTestId('controls-location-card')).toHaveCount(0);
  await expect(page.getByTestId('install-prompt')).toHaveCount(0);
  await expect(page.getByTestId('topbar-install-button')).toBeVisible();
  const header = page.locator('header');
  await expect(header.getByRole('link', { name: 'At a glance' })).toBeVisible();
  await expect(header.getByRole('link', { name: 'Lift times' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^glance$/i })).toHaveCount(0);

  // Footer has a link list, privacy policy, and admin link, with no contact
  // form and no Glance link. The contact form lives on its own page.
  const footer = page.locator('footer');
  await expect(footer.getByTestId('app-contact-form')).toHaveCount(0);
  await expect(footer.locator('textarea')).toHaveCount(0);
  for (const label of ['At a glance', 'Lift times', 'Privacy Policy', 'Contact']) {
    await expect(footer.getByRole('link', { name: label, exact: true })).toBeVisible();
  }
  await expect(footer.getByTestId('footer-admin-link')).toBeVisible();
  await expect(footer.getByRole('link', { name: /glance view/i })).toHaveCount(0);
  await expect(footer.getByRole('link', { name: 'Lift times' })).toHaveAttribute('href', '/lifts');
  await expect(footer.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
  await expect(footer.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact');
  await expect(footer.getByTestId('footer-docs-link')).toHaveCount(0);
  await expect(footer.getByTestId('footer-blog-link')).toHaveAttribute('href', 'https://vrtiq.com/blog/');
  await expect(header.getByRole('link', { name: /blog|docs/i })).toHaveCount(0);
  await expect(header.getByRole('link', { name: /admin/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /b2b|simulator/i })).toHaveCount(0);

  // Open the full board.
  await header.getByRole('link', { name: 'Lift times' }).click();
  await expect(page).toHaveURL(/\/lifts/);

  // Lift times is split into Lifts, Resorts, and Settings tabs.
  await expect(page.getByTestId('lift-tab-lifts')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('lift-tab-resorts')).toBeVisible();
  await expect(page.getByTestId('lift-tab-settings')).toBeVisible();
  await expect(page.getByTestId('lift-controls')).toHaveCount(0);
  await expect(page.getByTestId('install-prompt')).toHaveCount(0);
  await expect(page.getByTestId('app-contact-form')).toHaveCount(0);

  // Lifts tab: collapsible resort sections with lift cards and inline lift details.
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();
  await expect(page.getByTestId('resort-section-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('recommendation-card')).toBeVisible();
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-card-dodge-ridge')).toBeVisible();
  // Open lifts come first. Closed lifts sit at the bottom in a compact card.
  const alpentalCardIds = await page.locator('[data-testid="resort-section-alpental"] [data-testid^="lift-card-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')));
  expect(alpentalCardIds[alpentalCardIds.length - 1]).toBe('lift-card-sessel');
  await expect(page.getByTestId('lift-card-sessel')).toHaveAttribute('data-compact', 'true');
  await expect(page.getByRole('heading', { level: 2, name: 'Alpental', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Summit at Snoqualmie-West', exact: true })).toBeVisible();
  await expect(page.getByTestId('comparison-banner')).toHaveCount(0);
  await expect(page.getByTestId('snow-summary-alpental')).toHaveCount(0);

  // Lift details stay open on the card; only the runs served are folded.
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('Snow effect not measured yet');
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('real rider wait reports');
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('in new snow');
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('in base');
  await expect(page.getByTestId('arrival-estimate-armstrong-express')).toContainText('At the bottom in');
  await expect(page.getByTestId('provenance-armstrong-express')).toContainText(/Live reading|Forecast/);
  await expect(page.getByTestId('lift-details-armstrong-express')).toHaveCount(0);
  const runsServed = page.getByTestId('runs-served-armstrong-express');
  await expect(runsServed).toBeVisible();
  expect(await runsServed.evaluate((node) => node.open)).toBe(false);
  await runsServed.locator('summary').click();
  expect(await runsServed.evaluate((node) => node.open)).toBe(true);
  await expect(runsServed.locator('[data-testid^="lift-run-"]').first()).toBeVisible();

  // Public copy has no developer terms or raw field names.
  const bodyText = await page.locator('body').innerText();
  for (const banned of ['predictive_forecast', 'passive_geofence', 'anti-herding', 'B2B', 'Simulator', 'seed_token', 'resort_id', 'snow_impact_minutes', 'undefined', 'NaN']) {
    expect(bodyText).not.toContain(banned);
  }

  // The ski/snowboard switch is gone. Flat-exit notes show for every rider.
  await expect(page.getByTestId('mode-toggle')).toHaveCount(0);
  expect(await page.getByTestId('lift-card-armstrong-express').getAttribute('data-snowboard-highlight')).toBeNull();
  await expect(page.getByTestId('traverse-warning-international')).toBeVisible();
  await expect(page.getByTestId('snowboard-friendly-armstrong-express')).toHaveCount(0);

  // Best lift goals.
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  await page.getByTestId('goal-most_vert').click();
  await expect(page.getByTestId('goal-most_vert')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  for (const goal of ['green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park']) {
    await page.getByTestId(`goal-${goal}`).click();
    await expect(page.getByTestId(`goal-${goal}`)).toHaveAttribute('aria-pressed', 'true');
  }
  await page.getByTestId('goal-balanced').click();
  await expect(page.getByTestId('goal-balanced')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();

  // Pin a lift on the board and see it at a glance on the home page.
  const pin = page.getByTestId('pin-armstrong-express');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  const pinned = await page.evaluate(() => JSON.parse(localStorage.getItem('vrtiq_pinned_lifts') || '[]'));
  expect(pinned).toContain('armstrong-express');
  await header.getByRole('link', { name: 'At a glance' }).click();
  await expect(page.getByTestId('glance-recommendation')).toBeVisible();
  await expect(page.getByTestId('glance-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('glance-lift-armstrong-express')).toContainText('Armstrong Express');
  await page.getByTestId('glance-controls-link').click();
  await expect(page).toHaveURL(/\/lifts/);
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();

  // Resorts tab: comparison, favorite resorts, and snow/runs reports inside collapsible resorts.
  await page.getByTestId('lift-tab-resorts').click();
  await expect(page.getByTestId('lift-tab-resorts')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('comparison-banner')).toBeVisible();
  await expect(page.getByTestId('comparison-alpental')).toBeVisible();
  await expect(page.getByTestId('comparison-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('avg-wait-alpental')).toContainText('min');
  await expect(page.getByTestId('open-lifts-alpental')).toContainText('/');
  await expect(page.getByTestId('new-snow-alpental')).toContainText('in');
  await expect(page.locator('[data-testid^="best-pick-"]')).toHaveCount(1);
  await expect(page.getByTestId('resort-chip-alpental')).toBeVisible();
  await expect(page.getByTestId('resort-chip-snoqualmie-west')).toBeVisible();
  const favoriteAlpental = page.getByTestId('favorite-resort-alpental');
  await expect(favoriteAlpental).toBeVisible();
  expect(await favoriteAlpental.evaluate((node) => node.open)).toBe(false);
  await expect(page.getByTestId('snow-summary-alpental')).not.toBeVisible();
  await favoriteAlpental.locator('summary').click();
  expect(await favoriteAlpental.evaluate((node) => node.open)).toBe(true);
  await expect(page.getByTestId('snow-summary-alpental')).toBeVisible();
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('Snow report');
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('New snow (24h)');
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('Base depth');
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('Surface');
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('Wind');

  // Settings tab: voice, notifications, location, and install controls.
  await page.getByTestId('lift-tab-settings').click();
  await expect(page).toHaveURL(/tab=settings/);
  await expect(page.getByTestId('lift-controls')).toBeVisible();
  await expect(page.getByTestId('controls-voice-card')).toContainText('Start voice cues');
  await expect(page.getByTestId('controls-notifications-card')).toContainText('Turn on notifications');
  await expect(page.getByTestId('controls-location-card')).toContainText('Turn on location');
  await expect(page.getByTestId('install-prompt')).toBeVisible();

  // Location settings can be reopened and closed on Lift times.
  await page.getByTestId('controls-enable-location').click();
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await expect(page.getByTestId('background-location-prompt')).toBeVisible();
  await page.getByRole('button', { name: 'Close location settings' }).click();
  await expect(page.getByTestId('privacy-modal')).toHaveCount(0);

  // Old /glance bookmarks open the new At a glance home.
  await page.goto('/glance');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('glance-recommendation')).toBeVisible();
  await header.getByRole('link', { name: 'Lift times' }).click();
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();

  // Board snapshot is cached in IndexedDB for dead zones.
  await expect.poll(async () => page.evaluate(async () => {
    const keys = await new Promise((resolve, reject) => {
      const request = indexedDB.open('vrtiq-offline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction('kv', 'readonly');
        const keyRequest = tx.objectStore('kv').getAllKeys();
        keyRequest.onsuccess = () => resolve(keyRequest.result);
        keyRequest.onerror = () => reject(keyRequest.error);
      };
    });
    return keys.some((key) => String(key).startsWith('board:'));
  })).toBe(true);

  // Offline mode uses the saved board, then recovers when the connection returns.
  await context.setOffline(true);
  await expect(page.getByTestId('offline-indicator')).toBeVisible();
  await expect(page.getByTestId('offline-indicator')).toContainText('Offline');
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-card-julies')).toBeVisible();
  // The best-lift card still picks a reachable lift from the saved board.
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  await expect(page.getByTestId('recommendation-card')).not.toContainText('updates when you are back online');
  await context.setOffline(false);
  await expect(page.getByTestId('offline-indicator')).toHaveCount(0);
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
});

test('mobile layout and PWA readiness', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addInitScript(blockNeuralVoicePreload);
  const page = await context.newPage();
  await page.goto('/');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('glance-recommendation')).toBeVisible();
  await expect(page.getByTestId('glance-recommendation-lift')).toBeVisible();
  // At a glance stays simple and glove friendly: no small controls, huge text,
  // and one large target to open Lift times.
  await expect(page.getByTestId('controls-voice-card')).toHaveCount(0);
  await expect(page.getByTestId('install-prompt')).toHaveCount(0);
  const glanceCta = page.getByTestId('glance-controls-link');
  await expect(glanceCta).toBeVisible();
  const ctaBox = await glanceCta.boundingBox();
  expect(ctaBox.height).toBeGreaterThanOrEqual(60);
  const alertsToggle = page.getByTestId('glance-alerts-toggle');
  await expect(alertsToggle).toBeVisible();
  const alertsBox = await alertsToggle.boundingBox();
  expect(alertsBox.height).toBeGreaterThanOrEqual(60);
  const liftFontSize = await page.getByTestId('glance-recommendation-lift').evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(liftFontSize).toBeGreaterThanOrEqual(40);
  await expect(page.getByTestId('topbar-install-button')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  // Without a browser install event, the top bar Install button goes to the
  // install card on Lift times and explains the manual steps.
  await page.getByTestId('topbar-install-button').click();
  await expect(page).toHaveURL(/\/lifts/);
  await expect(page.getByTestId('install-prompt')).toBeVisible();
  await expect(page.getByTestId('install-help')).toBeVisible();
  await expect(page.getByTestId('install-help')).toContainText(/Install app|Add to Home Screen/);

  const manifestResponse = await page.request.get('/manifest.webmanifest');
  expect(manifestResponse.status()).toBe(200);
  const manifest = await manifestResponse.json();
  expect(manifest.short_name).toBe('vrtIQ');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  expect(manifest.icons.some((icon) => icon.sizes === '512x512')).toBe(true);
  expect(manifest.shortcuts.map((item) => item.name)).toEqual(expect.arrayContaining(['At a Glance', 'Lift Times']));

  const swReady = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const registration = await navigator.serviceWorker.ready;
    return Boolean(registration.active);
  });
  expect(swReady).toBe(true);
  await context.close();
});

test('at a glance and lift times controls: theme switch, install, notifications, voice settings, location, and footer contact and privacy', async ({ page }) => {
  await page.addInitScript(() => {
    window.__notifications = [];
    window.__installPrompted = false;
    class MockNotification {
      static permission = 'default';
      static requestPermission() {
        MockNotification.permission = 'granted';
        return Promise.resolve('granted');
      }
      constructor(title, options) {
        window.__notifications.push({ title, options });
      }
    }
    Object.defineProperty(window, 'Notification', { value: MockNotification, configurable: true, writable: true });
    if (typeof ServiceWorkerRegistration !== 'undefined') {
      Object.defineProperty(ServiceWorkerRegistration.prototype, 'showNotification', {
        value: function showNotification(title, options) {
          window.__notifications.push({ title, options });
          return Promise.resolve();
        },
        configurable: true,
        writable: true,
      });
    }
    window.__spoken = [];
    const mockSynth = {
      getVoices: () => [],
      speak: (utterance) => { window.__spoken.push(utterance.text); },
      cancel: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    class MockUtterance {
      constructor(text) {
        this.text = text;
        this.voice = null;
        this.lang = '';
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;
      }
    }
    Object.defineProperty(window, 'speechSynthesis', { value: mockSynth, configurable: true, writable: true });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: MockUtterance, configurable: true, writable: true });
    class MockAudio {
      constructor(src) { this.src = src; }
      play() { return Promise.resolve(); }
      pause() {}
    }
    Object.defineProperty(window, 'Audio', { value: MockAudio, configurable: true, writable: true });
  });
  await page.route('**/voice/model/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await expect(page.getByTestId('background-location-prompt')).toContainText('Allow location all the time');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('glance-recommendation')).toBeVisible();

  // One large button turns alerts on and plays the test line, then turns them off.
  const alertsToggle = page.getByTestId('glance-alerts-toggle');
  await expect(alertsToggle).toContainText('Turn alerts on');
  await expect(alertsToggle).toHaveAttribute('aria-pressed', 'false');
  const alertBox = await alertsToggle.boundingBox();
  expect(alertBox.height).toBeGreaterThanOrEqual(60);
  await alertsToggle.click();
  await expect(alertsToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(alertsToggle).toContainText('Turn alerts off');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_audio_enabled'))).toBe('1');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('vrtiq_notifications_enabled'))).toBe('1');
  await expect.poll(() => page.evaluate(() => window.__spoken || [])).toContain('This is what alerts will sound like.');
  await expect(page.getByTestId('glance-alerts-status')).toContainText('This is what alerts will sound like.');
  await alertsToggle.click();
  await expect(alertsToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(alertsToggle).toContainText('Turn alerts on');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_audio_enabled'))).toBe('0');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_notifications_enabled'))).toBe('0');

  // Light and dark mode switch and persist across reloads.
  expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(false);
  await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-label', 'Switch to dark mode');
  await page.getByTestId('theme-toggle').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_theme'))).toBe('dark');
  await page.reload();
  await expect(page.getByTestId('glance-recommendation')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
  await page.getByTestId('theme-toggle').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_theme'))).toBe('light');

  // At a glance has no extra controls. Open Lift times with its large link.
  await expect(page.getByTestId('controls-voice-card')).toHaveCount(0);
  await expect(page.getByTestId('controls-notifications-card')).toHaveCount(0);
  await expect(page.getByTestId('controls-location-card')).toHaveCount(0);
  await expect(page.getByTestId('home-resort-select')).toHaveCount(0);
  await expect(page.getByTestId('install-prompt')).toHaveCount(0);
  await page.getByTestId('glance-controls-link').click();
  await expect(page).toHaveURL(/\/lifts/);
  await expect(page.getByTestId('lift-tab-lifts')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-controls')).toHaveCount(0);
  await page.getByTestId('lift-tab-settings').click();
  await expect(page).toHaveURL(/tab=settings/);
  await expect(page.getByTestId('lift-controls')).toBeVisible();

  // Install prompt appears in Settings on Lift times and calls the browser prompt when offered.
  await expect(page.getByTestId('install-prompt')).toBeVisible();
  await page.getByTestId('install-button').click();
  await expect(page.getByTestId('install-help')).toBeVisible();
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt');
    event.prompt = () => {
      window.__installPrompted = true;
      return Promise.resolve();
    };
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);
  });
  await expect(page.getByTestId('install-button')).toContainText('Install vrtIQ');
  await page.getByTestId('install-button').click();
  await expect(page.getByTestId('install-status')).toContainText('Installing');
  expect(await page.evaluate(() => window.__installPrompted)).toBe(true);

  // Voice cues start from the Lift times control card with the new Kokoro voices.
  await expect(page.getByTestId('audio-toggle')).toContainText('Start voice cues');
  await expect(page.getByTestId('audio-toggle')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('voice-settings-toggle').click();
  const liftVoiceSelect = page.getByTestId('voice-select');
  await expect(liftVoiceSelect).toBeVisible();
  await expect(liftVoiceSelect).toHaveValue('kokoro:af_heart');
  await expect(liftVoiceSelect.locator('option')).toHaveCount(2);
  await expect(liftVoiceSelect.locator('option[value="kokoro:af_heart"]')).toContainText('Heart');
  await expect(liftVoiceSelect.locator('option[value="kokoro:am_michael"]')).toContainText('Michael');
  await liftVoiceSelect.selectOption('kokoro:am_michael');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_provider'))).toBe('kokoro');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_id'))).toBe('am_michael');
  await liftVoiceSelect.selectOption('kokoro:af_heart');
  await page.getByTestId('voice-panel-close').click();
  await page.getByTestId('audio-toggle').click();
  await expect(page.getByTestId('audio-toggle')).toContainText('Voice cues on');
  await expect(page.getByTestId('audio-toggle')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_audio_enabled'))).toBe('1');

  // Notifications turn on from the Lift times control card and stay local.
  await expect(page.getByTestId('controls-notifications-toggle')).toContainText('Turn on notifications');
  await page.getByTestId('controls-notifications-toggle').click();
  await expect(page.getByTestId('controls-notifications-toggle')).toContainText('Notifications on');
  await expect(page.getByTestId('controls-notifications-status')).toContainText('Next-lift notifications are on');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_notifications_enabled'))).toBe('1');
  await expect.poll(() => page.evaluate(() => (window.__notifications || []).length)).toBeGreaterThan(0);
  await page.getByTestId('controls-notifications-toggle').click();
  await expect(page.getByTestId('controls-notifications-toggle')).toContainText('Turn on notifications');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_notifications_enabled'))).toBe('0');

  // Browser location settings explain the background limit honestly.
  await expect(page.getByTestId('controls-background-enable')).toHaveCount(0);
  await page.getByTestId('controls-enable-location').click();
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await expect(page.getByTestId('background-location-prompt')).toContainText('Allow location all the time');
  await expect(page.getByTestId('background-location-prompt')).toContainText('only share location while the app is open');
  await page.getByRole('button', { name: 'Close location settings' }).click();
  await expect(page.getByTestId('privacy-modal')).toHaveCount(0);

  // The contact form is not on Lift times. Its footer link opens a separate page.
  const footer = page.locator('footer');
  await expect(page.getByTestId('app-contact-form')).toHaveCount(0);
  await footer.getByRole('link', { name: 'Contact', exact: true }).click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByTestId('app-contact-page')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Contact us' })).toBeVisible();
  await page.getByTestId('contact-name').fill('Home Rider');
  await page.getByTestId('contact-email').fill('home-rider@example.com');
  await page.getByTestId('contact-message').fill('Testing the app contact form.');
  await page.getByTestId('contact-submit').click();
  await expect(page.getByTestId('contact-status')).toContainText(/Thanks|received|sent/i);

  // Footer privacy policy opens inside the app, and links to the contact page.
  await footer.getByRole('link', { name: 'Privacy Policy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByTestId('app-privacy-page')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
  await expect(page.getByTestId('app-privacy-page')).toContainText('Allow all the time');
  await expect(page.getByTestId('app-privacy-page')).toContainText('Heart and Michael');
  await expect(page.getByTestId('app-privacy-page')).toContainText('Contact form');
  await expect(page.getByTestId('app-privacy-page').getByRole('link', { name: 'contact form' })).toHaveAttribute('href', '/contact');
  await expect(page.getByTestId('app-privacy-page')).toContainText('Super admins can create other admin accounts');
});

test('admin: footer link, login required, no public demo credentials, snow graph, lift status, and removed routes', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('onboarding-fallback').click();
  await page.getByTestId('footer-admin-link').click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId('login-form')).toBeVisible();
  const loginText = await page.getByTestId('login-form').innerText();
  expect(loginText).not.toContain('vrtiq-demo-2026');
  expect(loginText).not.toContain('Seeded demo');
  expect(loginText).not.toContain('JWT_SECRET');

  // Wrong password shows an error.
  await signIn(page, 'admin@vrtiq.app', 'wrong-password');
  await expect(page.getByTestId('login-error')).toBeVisible();

  // Correct admin login opens Mountains & lifts. Other admin sections have their own pages.
  await page.getByTestId('login-password').fill('vrtiq-demo-2026');
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId('admin-page-mountains')).toBeVisible();
  await expect(page.getByTestId('admin-nav')).toBeVisible();
  await expect(page.getByTestId('admin-snow-summary')).toBeVisible();
  await expect(page.getByTestId('admin-lifts')).toBeVisible();

  // Contact messages live on their own admin page.
  await page.getByTestId('admin-nav-contact').click();
  await expect(page).toHaveURL(/\/admin\/contact$/);
  await expect(page.getByTestId('admin-page-contact')).toBeVisible();
  await expect(page.getByTestId('admin-contact-messages')).toBeVisible();
  await expect(page.getByTestId('admin-contact-list')).toBeVisible();
  await expect(page.getByTestId('admin-contact-list')).toContainText('Home Rider');

  // Admin accounts and API access live on their own admin page.
  await page.getByTestId('admin-nav-accounts').click();
  await expect(page).toHaveURL(/\/admin\/accounts$/);
  await expect(page.getByTestId('admin-users-section')).toBeVisible();
  await expect(page.getByTestId('admin-api-keys-section')).toBeVisible();

  // Internal docs are readable only after super-admin sign-in.
  await page.getByTestId('admin-nav-docs').click();
  await expect(page).toHaveURL(/\/admin\/docs$/);
  await expect(page.getByTestId('admin-docs-section')).toBeVisible();
  await expect(page.getByTestId('admin-docs-content')).toContainText('vrtIQ');
  await expect(page.getByTestId('admin-openapi')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');

  // Analytics lives on its own admin page.
  await page.getByTestId('admin-nav-analytics').click();
  await expect(page).toHaveURL(/\/admin\/analytics$/);
  await expect(page.getByTestId('admin-page-analytics')).toBeVisible();
  await expect(page.getByTestId('admin-analytics')).toBeVisible();
  await expect(page.getByTestId('analytics-active-users')).toBeVisible();
  await expect(page.getByTestId('analytics-users-today')).toBeVisible();
  await expect(page.getByTestId('analytics-users-7d')).toBeVisible();
  await expect(page.getByTestId('analytics-predictions-today')).toBeVisible();
  await expect(page.getByTestId('analytics-avg-error')).toContainText('No checks yet');
  await expect(page.getByTestId('analytics-outlier-count')).toContainText('Flagged outliers0');
  await expect(page.getByTestId('admin-reports-summary')).toContainText('Rider wait reports');
  await expect(page.getByTestId('admin-usage-chart').locator('svg').first()).toBeVisible();

  // No demo outliers exist on a fresh database.
  await expect(page.getByTestId('admin-outliers')).toBeVisible();
  await expect(page.getByTestId('admin-outliers-empty')).toBeVisible();
  await expect(page.getByTestId('admin-outliers-count')).toContainText('0 flagged');

  // Click a lift: no app users are on it before any real heartbeat.
  await page.getByTestId('analytics-lift-toggle-armstrong-express').click();
  await expect(page.getByTestId('lift-activity-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-activity-empty-armstrong-express')).toBeVisible();

  // A real rider heartbeat with barometer motion shows a live rider and "Moving".
  await page.getByTestId('analytics-lift-toggle-armstrong-express').click();
  const now = Date.now();
  const access = await appAccess(page);
  const rider = await page.request.post('/api/v1/app/presence', {
    headers: access,
    data: {
      visitor_key: 'e2e-rider-key-0001',
      resort_id: 'alpental',
      lift_id: 'armstrong-express',
      state: 'riding',
      mode: 'location',
      queue_entered_at: new Date(now - 9 * 60_000).toISOString(),
      loaded_at: new Date(now - 60_000).toISOString(),
      wait_seconds: 480,
      motion_state: 'moving',
      motion_source: 'barometer',
      motion_seconds: 12,
    },
  });
  expect(rider.status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId('admin-analytics')).toBeVisible();
  await expect(page.getByTestId('analytics-users-today')).toContainText(/People today[1-9]/);
  await expect(page.getByTestId('admin-usage-chart').locator('.recharts-bar-rectangle path').first()).toBeVisible();
  await expect(page.getByTestId('analytics-lift-armstrong-express')).toContainText('Moving');
  await expect(page.getByTestId('analytics-lift-armstrong-express')).not.toContainText('Status from phone motion');
  await page.getByTestId('analytics-lift-toggle-armstrong-express').click();
  await expect(page.getByTestId('lift-activity-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-activity-count-armstrong-express')).toContainText('1 app user');
  await expect(page.getByTestId('lift-activity-people-armstrong-express')).toContainText('Riding now');
  await expect(page.getByTestId('lift-activity-people-armstrong-express')).toContainText('waited 8 min in line');
  await expect(page.getByTestId('lift-motion-activity-armstrong-express')).toContainText('Moving');
  await expect(page.getByTestId('lift-activity-accuracy-armstrong-express')).toContainText('No accuracy checks yet');
  await page.getByTestId('analytics-lift-toggle-armstrong-express').click();

  // A real long wait report becomes a flagged outlier with no demo data.
  const outlier = await page.request.post('/api/v1/observations/batch', {
    headers: access,
    data: {
      observations: [{
        lift_id: 'chair-2',
        observed_at_utc: new Date(now - 6 * 60_000).toISOString(),
        wait_seconds: 3000,
        source: 'passive_geofence',
      }],
    },
  });
  expect(outlier.status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId('admin-outliers-list')).toBeVisible();
  await expect(page.getByTestId('admin-outlier-0')).toContainText('Very long wait');
  await expect(page.getByTestId('admin-outlier-0')).toContainText('Chair 2');
  await expect(page.getByTestId('admin-outliers-count')).toContainText('1 flagged');

  // A flagged outlier can open its lift too.
  await page.getByTestId('admin-outlier-open-chair-2').click();
  await expect(page.getByTestId('lift-activity-chair-2')).toBeVisible();
  await expect(page.getByTestId('lift-activity-recent-chair-2')).toBeVisible();

  // Historical wait graph: pick one lift, a date range, and a time range.
  await expect(page.getByTestId('admin-wait-history')).toBeVisible();
  await expect(page.getByTestId('admin-history-from')).toBeVisible();
  await expect(page.getByTestId('admin-history-to')).toBeVisible();
  await expect(page.getByTestId('admin-history-start')).toBeVisible();
  await expect(page.getByTestId('admin-history-end')).toBeVisible();
  await page.getByTestId('admin-history-lift').selectOption('chair-2');
  await expect(page.getByTestId('admin-wait-history-chart').locator('svg').first()).toBeVisible();
  await expect(page.getByTestId('admin-wait-history-empty')).toHaveCount(0);
  await page.getByTestId('admin-history-from').fill('2030-01-01');
  await page.getByTestId('admin-history-to').fill('2030-01-01');
  await expect(page.getByTestId('admin-wait-history-empty')).toBeVisible();

  // Snow and lift data live on the Mountains & lifts page.
  await page.getByTestId('admin-nav-lifts').click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId('admin-snow-insights')).toBeVisible();
  await expect(page.getByTestId('snow-insight-chart')).toBeVisible();
  await expect(page.getByTestId('snow-insight-chart').locator('svg').first()).toBeVisible();
  await expect(page.getByTestId('snow-insight-chart').locator('.recharts-bar-rectangle path').first()).toBeVisible();
  await expect(page.getByTestId('admin-resort-select')).toHaveValue('alpental');
  // The real chair-2 wait report now feeds the snow graph and outlook.
  await expect(page.getByTestId('admin-today-outlook')).toContainText('waits average');
  await expect(page.getByTestId('admin-today-outlook')).toContainText('rider wait report');
  await expect(page.getByTestId('admin-snow-summary')).toContainText('New snow');
  await expect(page.getByTestId('admin-lifts')).toBeVisible();
  await expect(page.getByTestId('admin-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('admin-lift-armstrong-express')).toContainText('Snow effect not measured yet');

  // Filter the snow graph for the mountain with real reports.
  await page.getByTestId('chart-filter-powder').click();
  await expect(page.getByTestId('chart-filter-powder')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('snow-insight-chart').locator('.recharts-bar-rectangle path').first()).toBeVisible();

  // Switch mountains. The other mountain has no wait reports, so the graph
  // shows an honest empty state instead of estimates.
  await page.getByTestId('admin-resort-select').selectOption('snoqualmie-west');
  await expect(page.getByTestId('admin-lift-dodge-ridge')).toBeVisible();
  await expect(page.getByTestId('snow-insight-empty')).toBeVisible();
  await expect(page.getByTestId('admin-today-outlook')).toContainText('No rider wait reports yet');

  // A stopped chair on an open lift sets the board status to On hold by itself.
  const stopped = await page.request.post('/api/v1/app/presence', {
    headers: access,
    data: {
      visitor_key: 'e2e-rider-key-0001',
      resort_id: 'snoqualmie-west',
      lift_id: 'pacific-crest',
      state: 'riding',
      mode: 'location',
      queue_entered_at: new Date(now - 6 * 60_000).toISOString(),
      loaded_at: new Date(now - 2 * 60_000).toISOString(),
      wait_seconds: 240,
      motion_state: 'stopped',
      motion_source: 'barometer',
      motion_seconds: 60,
    },
  });
  expect(stopped.status()).toBe(200);
  await page.reload();
  await page.getByTestId('admin-resort-select').selectOption('snoqualmie-west');
  await expect(page.getByTestId('lift-status-admin-pacific-crest')).toHaveText('On hold');
  await expect(page.getByTestId('lift-motion-admin-pacific-crest')).toContainText('Stopped');
  await expect(page.getByTestId('lift-auto-pacific-crest')).toBeVisible();
  await expect(page.getByTestId('admin-lift-pacific-crest')).toContainText('Status from phone motion');

  // Lift status changes show in the admin list.
  await page.getByTestId('lift-status-dodge-ridge-wind_hold').click();
  await expect(page.getByTestId('admin-lift-dodge-ridge')).toContainText('Wind hold');
  await page.getByTestId('lift-status-dodge-ridge-open').click();
  await expect(page.getByTestId('admin-lift-dodge-ridge')).toContainText('Open');

  // Sign out returns to the login form.
  await page.getByTestId('admin-sign-out').click();
  await expect(page.getByTestId('login-form')).toBeVisible();

  // Removed pages are not found.
  await page.goto('/b2b');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.goto('/simulator');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('admin: operator account sees only its assigned mountain', async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await signIn(page, 'operator@alpental.com', 'alpental-demo-2026');
  await expect(page.getByTestId('admin-resort-name')).toHaveText('Alpental');
  await expect(page.getByTestId('admin-resort-select')).toHaveCount(0);
  await expect(page.getByTestId('admin-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('admin-lift-dodge-ridge')).toHaveCount(0);
  // Super-admin-only sections are hidden and redirect to Mountains & lifts.
  await expect(page.getByTestId('admin-nav-contact')).toHaveCount(0);
  await expect(page.getByTestId('admin-nav-accounts')).toHaveCount(0);
  await expect(page.getByTestId('admin-nav-docs')).toHaveCount(0);
  await page.goto('/admin/accounts');
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto('/admin/docs');
  await expect(page).toHaveURL(/\/admin$/);
  // Analytics is on its own page with the same assigned mountain only.
  await page.getByTestId('admin-nav-analytics').click();
  await expect(page).toHaveURL(/\/admin\/analytics$/);
  await expect(page.getByTestId('analytics-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('analytics-lift-dodge-ridge')).toHaveCount(0);
  await page.getByTestId('admin-nav-lifts').click();
  // Operators can edit their mountain and lifts, but cannot delete the mountain.
  await expect(page.getByTestId('admin-edit-lift-armstrong-express')).toBeVisible();
  await page.getByTestId('admin-edit-resort-toggle').click();
  await expect(page.getByTestId('admin-resort-editor')).toBeVisible();
  await expect(page.getByTestId('resort-map')).toBeVisible();
  await expect(page.getByTestId('admin-resort-delete')).toHaveCount(0);
  await page.getByTestId('admin-resort-cancel').click();
  await expect(page.getByTestId('admin-resort-editor')).toHaveCount(0);
});

test('admin: add a mountain and a lift with automation', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await signIn(page, 'admin@vrtiq.app', 'vrtiq-demo-2026');
  await expect(page.getByTestId('admin-page-mountains')).toBeVisible();
  await expect(page.getByTestId('admin-lifts')).toBeVisible();

  // Add a mountain with coordinates (no location lookup needed).
  await page.getByTestId('admin-add-resort-toggle').click();
  await expect(page.getByTestId('admin-add-resort-form')).toBeVisible();
  await page.getByTestId('admin-add-resort-name').fill('E2E Peak');
  await page.getByTestId('admin-add-resort-coordinates').fill('47.55, -121.45');
  await page.getByTestId('admin-add-resort-submit').click();
  await expect(page.getByTestId('admin-resort-select')).toHaveValue('e2e-peak');
  await expect(page.getByTestId('admin-lifts')).toContainText('E2E Peak Express');
  await expect(page.getByTestId('admin-lifts')).toContainText('0 of 1 lifts open');

  // Bad coordinate input shows a clear error and keeps the form open.
  await page.getByTestId('admin-add-resort-toggle').click();
  await page.getByTestId('admin-add-resort-name').fill('Broken Peak');
  await page.getByTestId('admin-add-resort-coordinates').fill('not-a-place');
  await page.getByTestId('admin-add-resort-submit').click();
  await expect(page.getByTestId('admin-add-resort-error')).toContainText('Coordinates must look like');
  await page.getByTestId('admin-add-resort-toggle').click();

  // Add a lift from a name only. Type, capacity, map zones, and curves are automatic.
  await page.getByTestId('admin-add-lift-toggle').click();
  await expect(page.getByTestId('admin-add-lift-form')).toBeVisible();
  // The create form lists lifts at this resort as checkboxes and starts with all checked.
  const addAccessBoxes = page.locator('[data-testid^="admin-add-lift-access-"]');
  await expect(addAccessBoxes).toHaveCount(1);
  await expect(addAccessBoxes.first()).toBeChecked();
  await expect(page.getByTestId('admin-add-lift-form').getByTestId('cross-resort-picker')).toBeVisible();
  await page.getByTestId('admin-add-lift-name').fill('E2E Magic Carpet');
  await page.getByTestId('admin-add-lift-status').selectOption('open');
  await page.getByTestId('admin-add-lift-submit').click();
  await expect(page.getByTestId('admin-add-lift-form')).toHaveCount(0);
  await expect(page.getByTestId('admin-lifts')).toContainText('E2E Magic Carpet');
  await expect(page.getByTestId('admin-lifts')).toContainText('1 of 2 lifts open');
  await expect(page.locator('[data-testid^="admin-lift-"]').filter({ hasText: 'E2E Magic Carpet' })).toContainText('2 of 2 runs open');
  const token = await page.evaluate(() => localStorage.getItem('vrtiq_token'));
  const peakDetail = await (await page.request.get('/api/v1/admin/resorts/e2e-peak', { headers: { Authorization: `Bearer ${token}` } })).json();
  const addedCarpet = peakDetail.lifts.find((lift) => lift.name === 'E2E Magic Carpet');
  const starterLift = peakDetail.lifts.find((lift) => lift.name === 'E2E Peak Express');
  expect(addedCarpet.next_lift_mode).toBe('custom');
  expect(addedCarpet.accessible_lift_ids).toEqual([starterLift.id]);

  // The public board shows the new mountain and its open lift.
  await page.goto('/lifts?resorts=e2e-peak');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('resort-section-e2e-peak')).toBeVisible();
  await expect(page.getByTestId('resort-section-e2e-peak')).toContainText('E2E Peak');
  await expect(page.getByTestId('lift-card-e2e-peak-e2e-magic-carpet')).toBeVisible();
  await expect(page.getByTestId('resort-avg-wait-e2e-peak')).toContainText('Average');
});

test('admin analytics is mobile friendly', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addInitScript(blockNeuralVoicePreload);
  const page = await context.newPage();
  const now = Date.now();
  const access = await appAccess(page);
  const rider = await page.request.post('/api/v1/app/presence', {
    headers: access,
    data: {
      visitor_key: 'e2e-mobile-rider-0001',
      resort_id: 'alpental',
      lift_id: 'armstrong-express',
      state: 'riding',
      mode: 'location',
      queue_entered_at: new Date(now - 8 * 60_000).toISOString(),
      loaded_at: new Date(now - 60_000).toISOString(),
      wait_seconds: 420,
      motion_state: 'moving',
      motion_source: 'gps',
      motion_seconds: 20,
    },
  });
  expect(rider.status()).toBe(200);
  await page.goto('/admin');
  await signIn(page, 'admin@vrtiq.app', 'vrtiq-demo-2026');
  await page.getByTestId('admin-nav-analytics').click();
  await expect(page).toHaveURL(/\/admin\/analytics$/);
  await expect(page.getByTestId('admin-analytics')).toBeVisible();
  await expect(page.getByTestId('admin-usage-chart').locator('svg').first()).toBeVisible();
  await expect(page.getByTestId('admin-wait-history')).toBeVisible();
  await expect(page.getByTestId('admin-outliers')).toBeVisible();
  await page.getByTestId('analytics-lift-toggle-armstrong-express').click();
  await expect(page.getByTestId('lift-activity-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-activity-people-armstrong-express')).toContainText('Riding now');
  // Both add forms and the map editor fit on a phone screen without sideways scrolling.
  await page.getByTestId('admin-nav-lifts').click();
  await expect(page.getByTestId('admin-page-mountains')).toBeVisible();
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  await page.getByTestId('admin-add-resort-toggle').click();
  await expect(page.getByTestId('admin-add-resort-form')).toBeVisible();
  await page.getByTestId('admin-add-lift-toggle').click();
  await expect(page.getByTestId('admin-add-lift-form')).toBeVisible();
  let overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByTestId('admin-edit-resort-toggle').click();
  await expect(page.getByTestId('resort-map')).toBeVisible();
  await expect(page.getByTestId('resort-map-vertex-perimeter-0')).toBeVisible();
  overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await context.close();
});

test('admin: create admins with different access levels and edit next-lift connections', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await signIn(page, 'admin@vrtiq.app', 'vrtiq-demo-2026');
  await expect(page.getByTestId('admin-page-mountains')).toBeVisible();

  // Admin accounts are on their own page with access-level choices.
  await page.getByTestId('admin-nav-accounts').click();
  await expect(page).toHaveURL(/\/admin\/accounts$/);
  await expect(page.getByTestId('admin-users-section')).toBeVisible();
  await expect(page.getByTestId('admin-user-level').locator('option')).toHaveText([
    'Super admin', 'Resort manager', 'Lift operator', 'Viewer',
  ]);
  await expect(page.getByTestId('admin-user-list')).toContainText('admin@vrtiq.app');
  await expect(page.getByTestId('admin-user-list')).toContainText('operator@summitwest.com');

  // Create an API key for an approved client, use it once, then revoke it.
  await expect(page.getByTestId('admin-api-keys-section')).toBeVisible();
  await page.getByTestId('admin-api-key-name').fill('E2E Partner');
  await page.getByTestId('admin-api-key-plan').selectOption('partner');
  await page.getByTestId('admin-api-key-scope').selectOption('read');
  await page.getByTestId('admin-api-key-rate').fill('120');
  await page.getByTestId('admin-api-key-submit').click();
  await expect(page.getByTestId('admin-api-key-created')).toBeVisible();
  const issuedKey = (await page.getByTestId('admin-api-key-created').locator('code').innerText()).trim();
  expect(issuedKey).toMatch(/^vrtiq_live_[a-f0-9]+$/);
  const adminToken = await page.evaluate(() => localStorage.getItem('vrtiq_token'));
  const keyList = await (await page.request.get('/api/v1/admin/api-keys', { headers: { Authorization: `Bearer ${adminToken}` } })).json();
  expect(keyList.clients[0]).not.toHaveProperty('key_hash');
  expect((await page.request.get('/api/v1/board', { headers: { 'X-API-Key': issuedKey } })).status()).toBe(200);
  await page.getByTestId('admin-api-key-revoke-' + keyList.clients[0].id).click();
  await expect(page.getByTestId('admin-api-key-list')).toContainText('Revoked');
  expect((await page.request.get('/api/v1/board', { headers: { 'X-API-Key': issuedKey } })).status()).toBe(401);

  // Create a viewer account for Alpental.
  await page.getByTestId('admin-user-email').fill('e2e-viewer@alpental.com');
  await page.getByTestId('admin-user-password').fill('e2e-viewer-pass-2026');
  await page.getByTestId('admin-user-level').selectOption('viewer');
  await page.getByTestId('admin-user-resort').selectOption('alpental');
  await page.getByTestId('admin-user-submit').click();
  await expect(page.getByTestId('admin-user-list')).toContainText('e2e-viewer@alpental.com');
  const token = await page.evaluate(() => localStorage.getItem('vrtiq_token'));
  const usersResponse = await page.request.get('/api/v1/admin/users', { headers: { Authorization: `Bearer ${token}` } });
  const users = (await usersResponse.json()).users;
  const viewer = users.find((account) => account.email === 'e2e-viewer@alpental.com');
  expect(viewer.access_level).toBe('viewer');
  expect(viewer.assigned_resort_id).toBe('alpental');

  // The new viewer can sign in but cannot change lift status.
  const viewerLogin = await page.request.post('/api/v1/auth/login', { data: { email: 'e2e-viewer@alpental.com', password: 'e2e-viewer-pass-2026' } });
  expect(viewerLogin.status()).toBe(200);
  const viewerToken = (await viewerLogin.json()).token;
  expect((await page.request.post('/api/v1/admin/lifts/armstrong-express/status', {
    headers: { Authorization: `Bearer ${viewerToken}` },
    data: { status: 'closed' },
  })).status()).toBe(403);

  // Promote the account to Lift operator, reset its password, and verify both.
  await page.getByTestId(`admin-user-level-${viewer.id}`).selectOption('operator');
  await page.getByTestId(`admin-user-password-${viewer.id}`).fill('e2e-operator-pass-2026');
  await page.getByTestId(`admin-user-save-${viewer.id}`).click();
  const viewerRow = page.getByTestId(`admin-user-row-${viewer.id}`);
  await expect(viewerRow).toContainText('Lift operator');
  await expect(page.getByTestId('admin-notice')).toContainText('Saved access for e2e-viewer@alpental.com');
  expect((await page.request.post('/api/v1/auth/login', { data: { email: 'e2e-viewer@alpental.com', password: 'e2e-viewer-pass-2026' } })).status()).toBe(401);
  const newLogin = await page.request.post('/api/v1/auth/login', { data: { email: 'e2e-viewer@alpental.com', password: 'e2e-operator-pass-2026' } });
  expect(newLogin.status()).toBe(200);
  const operatorToken = (await newLogin.json()).token;
  expect((await page.request.post('/api/v1/admin/lifts/armstrong-express/status', {
    headers: { Authorization: `Bearer ${operatorToken}` },
    data: { status: 'open' },
  })).status()).toBe(200);

  // Remove the test account.
  await page.getByTestId(`admin-user-delete-${viewer.id}`).click();
  await expect(viewerRow).toHaveCount(0);
  await expect(page.getByTestId('admin-notice')).toContainText('Removed e2e-viewer@alpental.com');

  // Accessible lifts and cross-resort connections are edited on each lift.
  await page.getByTestId('admin-nav-lifts').click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId('admin-page-mountains')).toBeVisible();
  await page.getByTestId('admin-resort-select').selectOption('snoqualmie-west');
  await expect(page.getByTestId('admin-lift-wildside')).toBeVisible();
  await page.getByTestId('admin-edit-lift-wildside').click();
  await expect(page.getByTestId('admin-lift-editor')).toBeVisible();
  const accessibleFieldset = page.getByTestId('accessible-lifts-fieldset');
  await expect(accessibleFieldset).toContainText("Julie's");
  await expect(page.getByTestId('admin-lift-access-julies')).toBeChecked();
  await expect(page.getByTestId('admin-lift-access-dodge-ridge')).toBeChecked();
  // Other-resort lifts never appear as same-resort checkboxes.
  await expect(page.getByTestId('admin-lift-access-triple-60')).toHaveCount(0);
  await expect(page.getByTestId('admin-lift-access-central-express')).toHaveCount(0);
  // Only the lift's actual cross-resort connection is listed at first.
  const crossPicker = page.getByTestId('cross-resort-picker');
  await expect(crossPicker).toContainText('Triple 60');
  await expect(crossPicker).not.toContainText('Central Express');
  // Uncheck a same-resort lift, then search by resort and lift for a new connection.
  await page.getByTestId('admin-lift-access-julies').uncheck();
  await page.getByTestId('admin-cross-resort-search').fill('Snoqualmie-Central');
  await expect(crossPicker).not.toContainText('Silver Fir');
  await page.getByTestId('admin-cross-resort-option-snoqualmie-central').click();
  await page.getByTestId('admin-cross-lift-search').fill('Central Express');
  await page.getByTestId('admin-cross-lift-option-central-express').click();
  await expect(page.getByTestId('admin-lift-external-central-express')).toBeVisible();
  const liftSavePromise = page.waitForResponse((response) => response.url().includes('/api/v1/admin/lifts/wildside') && response.request().method() === 'PUT');
  await page.getByTestId('admin-lift-save').click();
  const liftSave = await liftSavePromise;
  expect(liftSave.status()).toBe(200);
  const savedWildside = await liftSave.json();
  expect(savedWildside.next_lift_mode).toBe('custom');
  expect(savedWildside.accessible_lift_ids).not.toContain('julies');
  expect(savedWildside.accessible_lift_ids).toEqual(expect.arrayContaining(['triple-60', 'central-express', 'dodge-ridge', 'pacific-crest']));
  expect(savedWildside.cross_resort_connections.map((connection) => connection.to_lift_id).sort()).toEqual(['central-express', 'triple-60']);
  await expect(page.getByTestId('admin-lift-editor')).toHaveCount(0);
  const access = await appAccess(page);
  const firstRouting = await page.request.post('/api/v1/routing/recommend', {
    headers: access,
    data: { from_lift_id: 'wildside', goal: 'balanced', count: 1, preview: true },
  });
  expect(firstRouting.status()).toBe(200);
  const firstRoutingIds = (await firstRouting.json()).accessible_lifts.map((lift) => lift.lift_id);
  expect(firstRoutingIds).toEqual(expect.arrayContaining(['triple-60', 'central-express']));
  expect(firstRoutingIds).not.toContain('julies');

  // Restore Julie's and remove the added connection.
  await page.getByTestId('admin-edit-lift-wildside').click();
  await expect(page.getByTestId('admin-lift-editor')).toBeVisible();
  await page.getByTestId('admin-lift-access-julies').check();
  await page.getByTestId('admin-lift-external-remove-central-express').click();
  const restorePromise = page.waitForResponse((response) => response.url().includes('/api/v1/admin/lifts/wildside') && response.request().method() === 'PUT');
  await page.getByTestId('admin-lift-save').click();
  const restored = await restorePromise;
  expect(restored.status()).toBe(200);
  const restoredWildside = await restored.json();
  expect(restoredWildside.accessible_lift_ids).toEqual(expect.arrayContaining(['julies', 'triple-60', 'dodge-ridge', 'pacific-crest']));
  expect(restoredWildside.accessible_lift_ids).not.toContain('central-express');
  expect(restoredWildside.cross_resort_connections.map((connection) => connection.to_lift_id)).toEqual(['triple-60']);
  const restoredRouting = await page.request.post('/api/v1/routing/recommend', {
    headers: access,
    data: { from_lift_id: 'wildside', goal: 'balanced', count: 1, preview: true },
  });
  expect(restoredRouting.status()).toBe(200);
  const restoredIds = (await restoredRouting.json()).accessible_lifts.map((lift) => lift.lift_id);
  expect(restoredIds).toEqual(expect.arrayContaining(['julies', 'triple-60']));
  expect(restoredIds).not.toContain('central-express');
});

test('voice settings: offline neural voice, device fallback, saved choice, and voice cue tests', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const voices = [
      { name: 'eSpeak English', lang: 'en-US', voiceURI: 'espeak-en', default: true, localService: true },
      { name: 'Microsoft Aria Online (Natural)', lang: 'en-US', voiceURI: 'aria-natural', default: false, localService: false },
      { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', default: false, localService: true },
      { name: 'Google Deutsch', lang: 'de-DE', voiceURI: 'google-de', default: false, localService: false },
    ];
    const spoken = [];
    window.__spoken = spoken;
    const mockSynth = {
      getVoices: () => voices,
      speak: (utterance) => { spoken.push({ text: utterance.text, voice: utterance.voice?.voiceURI || '' }); },
      cancel: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    class MockUtterance {
      constructor(text) {
        this.text = text;
        this.voice = null;
        this.lang = '';
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;
      }
    }
    Object.defineProperty(window, 'speechSynthesis', { value: mockSynth, configurable: true });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: MockUtterance, configurable: true, writable: true });
    // Capture the neural audio blob URL without opening an audio device.
    window.__playedAudio = [];
    class MockAudio {
      constructor(src) { this.src = src; this.onended = null; }
      play() { window.__playedAudio.push(this.src); return Promise.resolve(); }
      pause() {}
    }
    Object.defineProperty(window, 'Audio', { value: MockAudio, configurable: true, writable: true });
  });

  await page.goto('/lifts');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  await page.getByTestId('lift-tab-settings').click();
  await expect(page.getByTestId('controls-voice-card')).toBeVisible();
  // The selected neural voice starts loading as soon as the app opens.
  await expect(page.getByTestId('controls-voice-status')).toContainText(/Heart neural voice|Loading Heart|Preparing Heart/);
  await expect(page.getByTestId('audio-toggle')).toContainText('Start voice cues');
  await page.getByTestId('audio-toggle').click();
  await expect(page.getByTestId('audio-toggle')).toContainText('Voice cues on');
  // Turning on voice cues plays the pre-made start cue by itself, using the
  // neural voice, and unlocks one reusable audio element for later cues.
  await expect.poll(
    () => page.evaluate(() => window.__playedAudio.filter((src) => src.startsWith('blob:')).length),
    { timeout: 45_000 }
  ).toBeGreaterThanOrEqual(1);
  const blobCount = await page.evaluate(() => window.__playedAudio.filter((src) => src.startsWith('blob:')).length);
  expect(await page.evaluate(() => window.__spoken)).toHaveLength(0);
  await expect(page.getByTestId('controls-voice-status')).toContainText('loaded and ready', { timeout: 30_000 });

  // Voice settings open inside the same card as the voice control.
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('controls-voice-card').getByTestId('voice-panel')).toBeVisible();
  const voiceSelect = page.getByTestId('voice-select');
  await expect(voiceSelect).toBeVisible();
  // The built-in Kokoro voices are first and default; English device voices follow.
  await expect(voiceSelect.locator('option')).toHaveCount(5);
  await expect(voiceSelect).toHaveValue('kokoro:af_heart');
  await expect(voiceSelect.locator('option[value="kokoro:am_michael"]')).toContainText('Michael');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('loaded and ready');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('neural voice');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('offline');
  await expect(page.getByTestId('voice-cue-preview')).toContainText('Next up is');

  // There is one play option. It plays the cue currently shown on the board.
  const previewCue = (await page.getByTestId('voice-cue-preview').innerText()).replace(/[“”]/g, '');
  await expect(page.getByTestId('voice-test-play')).toHaveCount(1);
  await expect(page.getByTestId('voice-test-play')).toContainText('Test voice');
  await expect(page.getByTestId('voice-test-next')).toHaveCount(0);
  await expect(page.getByTestId('voice-test-no-lift')).toHaveCount(0);
  await page.getByTestId('voice-test-play').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the cue', { timeout: 8_000 });
  const playedAfterTest = await page.evaluate(() => window.__playedAudio.filter((src) => src.startsWith('blob:')));
  expect(playedAfterTest).toHaveLength(blobCount + 1);
  expect(playedAfterTest[playedAfterTest.length - 1]).toMatch(/^blob:/);
  expect(await page.evaluate(() => window.__spoken)).toHaveLength(0);
  await page.getByTestId('voice-stop').click();

  // Pick a device voice and test the same cue with it.
  await voiceSelect.selectOption('samantha');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_provider'))).toBe('browser');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_uri'))).toBe('samantha');
  await page.getByTestId('voice-test-play').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the cue');
  let spoken = await page.evaluate(() => window.__spoken);
  expect(spoken[spoken.length - 1].text).toBe(previewCue);
  expect(spoken[spoken.length - 1].voice).toBe('samantha');
  await page.getByTestId('voice-stop').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Voice stopped');

  // A robotic-sounding device voice can be chosen, and the choice survives a reload.
  await voiceSelect.selectOption('espeak-en');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('Tip:');
  await page.reload();
  await expect(page.getByTestId('lift-controls')).toBeVisible();
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-select')).toHaveValue('espeak-en');

  // Switching back to the Kokoro neural voices saves the chosen voice too.
  await page.getByTestId('voice-select').selectOption('kokoro:af_heart');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_provider'))).toBe('kokoro');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_id'))).toBe('af_heart');
  await page.reload();
  await expect(page.getByTestId('lift-controls')).toBeVisible();
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-select')).toHaveValue('kokoro:af_heart');
  await page.getByTestId('voice-select').selectOption('kokoro:am_michael');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_id'))).toBe('am_michael');
  await page.reload();
  await expect(page.getByTestId('lift-controls')).toBeVisible();
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-select')).toHaveValue('kokoro:am_michael');
  await page.getByTestId('voice-panel-close').click();
  await expect(page.getByTestId('voice-panel')).toHaveCount(0);
});

test('admin: edit and delete resorts and lifts, including geofences on the map', async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await signIn(page, 'admin@vrtiq.app', 'vrtiq-demo-2026');
  await expect(page.getByTestId('admin-page-mountains')).toBeVisible();
  await expect(page.getByTestId('admin-lifts')).toBeVisible();

  // Add a disposable mountain (with coordinates, so no place lookup is needed).
  await page.getByTestId('admin-add-resort-toggle').click();
  await page.getByTestId('admin-add-resort-name').fill('Map Edit Peak');
  await page.getByTestId('admin-add-resort-coordinates').fill('47.75, -121.35');
  await page.getByTestId('admin-add-resort-submit').click();
  await expect(page.getByTestId('admin-resort-select')).toHaveValue('map-edit-peak');
  await expect(page.getByTestId('admin-lifts')).toContainText('Map Edit Peak Express');
  await expect(page.getByTestId('admin-notice')).toContainText('Snow data loads in the background');

  const token = await page.evaluate(() => localStorage.getItem('vrtiq_token'));
  const detailBefore = await (await page.request.get('/api/v1/admin/resorts/map-edit-peak', {
    headers: { Authorization: `Bearer ${token}` },
  })).json();
  const starterLift = detailBefore.lifts[0];

  // Edit the mountain fields, add a point to the mountain area on the map, then
  // type a coordinate to replace the mountain area with a standard box.
  await page.getByTestId('admin-edit-resort-toggle').click();
  await expect(page.getByTestId('admin-resort-editor')).toBeVisible();
  await expect(page.getByTestId('resort-map')).toBeVisible();
  await expect(page.getByTestId('resort-map-vertex-perimeter-0')).toBeVisible();
  await expect(page.getByTestId('resort-map-coord-size')).toContainText('2.2 km × 2.2 km');
  await page.getByTestId('resort-map-add-perimeter-0').click();
  await expect(page.locator('[data-testid^="resort-map-vertex-perimeter-"]')).toHaveCount(9);
  await page.getByTestId('resort-map-coord-lat').fill('47.7505');
  await page.getByTestId('resort-map-coord-lng').fill('-121.3505');
  await page.getByTestId('resort-map-coord-create').click();
  await expect(page.locator('[data-testid^="resort-map-vertex-perimeter-"]')).toHaveCount(4);
  await page.getByTestId('admin-resort-edit-region').fill('Map Test Range, WA');
  await page.getByTestId('admin-resort-edit-base').fill('3500');
  const resortSavePromise = page.waitForResponse((response) => response.url().includes('/api/v1/admin/resorts/map-edit-peak') && response.request().method() === 'PUT');
  await page.getByTestId('admin-resort-save').click();
  const resortSave = await resortSavePromise;
  expect(resortSave.status()).toBe(200);
  const resortSaved = await resortSave.json();
  expect(resortSaved.resort.region).toBe('Map Test Range, WA');
  expect(resortSaved.resort.base_elevation_ft).toBe(3500);
  expect(resortSaved.resort.perimeter_polygon.coordinates[0]).toHaveLength(5);
  const perimeterRing = resortSaved.resort.perimeter_polygon.coordinates[0].slice(0, 4);
  const perimeterLat = perimeterRing.reduce((sum, [, lat]) => sum + lat, 0) / 4;
  const perimeterLng = perimeterRing.reduce((sum, [lng]) => sum + lng, 0) / 4;
  expect(perimeterLat).toBeCloseTo(47.7505, 4);
  expect(perimeterLng).toBeCloseTo(-121.3505, 4);
  await expect(page.getByTestId('admin-resort-editor')).toHaveCount(0);
  await expect(page.getByTestId('admin-notice')).toContainText('Mountain details saved');

  // Edit the lift fields, add a queue-zone point, replace the queue zone with a
  // standard box from a typed coordinate, and drag a chair-load point on the map.
  await page.getByTestId(`admin-edit-lift-${starterLift.id}`).click();
  await expect(page.getByTestId('admin-lift-editor')).toBeVisible();
  await expect(page.getByTestId('lift-map')).toBeVisible();
  await expect(page.getByTestId('lift-map-vertex-queue_entry_geofence-0')).toBeVisible();
  await expect(page.getByTestId('lift-map-coord-size')).toContainText('70 m × 55 m');
  await page.getByTestId('lift-map-add-queue_entry_geofence-0').click();
  await expect(page.locator('[data-testid^="lift-map-vertex-queue_entry_geofence-"]')).toHaveCount(5);
  await page.getByTestId('lift-map-coord-lat').fill('47.7550');
  await page.getByTestId('lift-map-coord-lng').fill('-121.3550');
  await page.getByTestId('lift-map-coord-create').click();
  await expect(page.locator('[data-testid^="lift-map-vertex-queue_entry_geofence-"]')).toHaveCount(4);
  await page.getByTestId('lift-map-tab-chair_load_geofence').click();
  await expect(page.getByTestId('lift-map-coord-size')).toContainText('55 m × 50 m');
  const chairVertex = page.getByTestId('lift-map-vertex-chair_load_geofence-0');
  await expect(chairVertex).toBeVisible();
  const vertexBox = await chairVertex.boundingBox();
  await page.mouse.move(vertexBox.x + vertexBox.width / 2, vertexBox.y + vertexBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(vertexBox.x + vertexBox.width / 2 + 14, vertexBox.y + vertexBox.height / 2 + 6, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('lift-map')).toContainText('Point 1:');
  await page.getByTestId('admin-lift-edit-name').fill('Map Edit Express');
  await page.getByTestId('admin-lift-edit-capacity').fill('2100');
  await page.getByTestId('admin-lift-edit-status').selectOption('open');
  await page.getByTestId('admin-lift-edit-terrain-blue').check();
  const liftSavePromise = page.waitForResponse((response) => response.url().includes(`/api/v1/admin/lifts/${starterLift.id}`) && response.request().method() === 'PUT');
  await page.getByTestId('admin-lift-save').click();
  const liftSave = await liftSavePromise;
  expect(liftSave.status()).toBe(200);
  const liftSaved = await liftSave.json();
  expect(liftSaved).toMatchObject({
    name: 'Map Edit Express', uphill_capacity_per_hour: 2100, status: 'open', active_runs_count: 4,
  });
  expect(liftSaved.terrain_difficulty).toContain('blue');
  expect(liftSaved.queue_entry_geofence.coordinates[0]).toHaveLength(5);
  const queueRing = liftSaved.queue_entry_geofence.coordinates[0].slice(0, 4);
  const queueLat = queueRing.reduce((sum, [, lat]) => sum + lat, 0) / 4;
  const queueLng = queueRing.reduce((sum, [lng]) => sum + lng, 0) / 4;
  expect(queueLat).toBeCloseTo(47.755, 4);
  expect(queueLng).toBeCloseTo(-121.355, 4);
  expect(JSON.stringify(liftSaved.chair_load_geofence)).not.toBe(JSON.stringify(starterLift.chair_load_geofence));
  await expect(page.getByTestId('admin-lift-editor')).toHaveCount(0);
  await expect(page.getByTestId('admin-notice')).toContainText('Saved Map Edit Express');
  await expect(page.getByTestId('admin-lifts')).toContainText('1 of 1 lifts open');

  // Delete the lift, with confirmation.
  await page.getByTestId(`admin-edit-lift-${starterLift.id}`).click();
  await page.getByTestId('admin-lift-delete').click();
  await expect(page.getByTestId('admin-lift-delete-confirm')).toBeVisible();
  const liftDeletePromise = page.waitForResponse((response) => response.url().includes(`/api/v1/admin/lifts/${starterLift.id}`) && response.request().method() === 'DELETE');
  await page.getByTestId('admin-confirm-delete-lift').click();
  expect((await liftDeletePromise).status()).toBe(200);
  await expect(page.getByTestId(`admin-lift-${starterLift.id}`)).toHaveCount(0);
  await expect(page.getByTestId('admin-lifts')).not.toContainText('Map Edit Express');
  await expect(page.getByTestId('admin-lifts')).toContainText('0 of 0 lifts open');
  await expect(page.getByTestId('admin-notice')).toContainText('Deleted Map Edit Express');

  // Delete the mountain, with confirmation.
  await page.getByTestId('admin-edit-resort-toggle').click();
  await expect(page.getByTestId('admin-resort-editor')).toBeVisible();
  await page.getByTestId('admin-resort-delete').click();
  await expect(page.getByTestId('admin-resort-delete-confirm')).toBeVisible();
  const resortDeletePromise = page.waitForResponse((response) => response.url().includes('/api/v1/admin/resorts/map-edit-peak') && response.request().method() === 'DELETE');
  await page.getByTestId('admin-confirm-delete-resort').click();
  expect((await resortDeletePromise).status()).toBe(200);
  await expect(page.getByTestId('admin-resort-editor')).toHaveCount(0);
  await expect(page.getByTestId('admin-resort-select').locator('option[value="map-edit-peak"]')).toHaveCount(0);
  await expect(page.getByTestId('admin-notice')).toContainText('Deleted Map Edit Peak');
  await expect(page.getByTestId('admin-lifts')).not.toContainText('Map Edit Peak Express');
});

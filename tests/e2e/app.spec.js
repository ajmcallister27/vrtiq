import { test, expect } from '@playwright/test';

async function signIn(page, email, password) {
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
}

test('public board: onboarding, snow data on predictions, goals, glance, offline cache, footer admin link, and clean copy', async ({ page, context }) => {
  const presenceResponse = page.waitForResponse((response) => response.url().includes('/api/v1/app/presence') && response.request().method() === 'POST');
  await page.goto('/');
  expect((await presenceResponse).status()).toBe(200);
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_visitor_key'))).toBeTruthy();
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await expect(page.getByTestId('onboarding-enable')).toBeVisible();
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('privacy-modal')).toHaveCount(0);
  await expect(page.getByTestId('fallback-mode-chip')).toBeVisible();

  // Both launch mountains load with lift cards, comparison, and snow reports.
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();
  await expect(page.getByTestId('resort-section-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('comparison-banner')).toBeVisible();
  await expect(page.getByTestId('comparison-alpental')).toBeVisible();
  await expect(page.getByTestId('comparison-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('avg-wait-alpental')).toContainText('min');
  await expect(page.getByTestId('open-lifts-alpental')).toContainText('/');
  await expect(page.getByTestId('new-snow-alpental')).toContainText('in');
  await expect(page.locator('[data-testid^="best-pick-"]')).toHaveCount(1);
  await expect(page.getByTestId('resort-chip-alpental')).toBeVisible();
  await expect(page.getByTestId('resort-chip-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-card-dodge-ridge')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Alpental', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Summit at Snoqualmie-West', exact: true })).toBeVisible();

  // Snow report and snow effect on each lift prediction.
  await expect(page.getByTestId('snow-summary-alpental')).toBeVisible();
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('New snow (24h)');
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('Base depth');
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('Surface');
  await expect(page.getByTestId('snow-summary-alpental')).toContainText('Wind');
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('Snow effect not measured yet');
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('real rider wait reports');
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('in new snow');
  await expect(page.getByTestId('snow-effect-armstrong-express')).toContainText('in base');
  await expect(page.getByTestId('arrival-estimate-armstrong-express')).toContainText('At the bottom in');
  await expect(page.getByTestId('provenance-armstrong-express')).toContainText(/Live reading|Forecast/);

  // Public copy has no developer terms or raw field names.
  const bodyText = await page.locator('body').innerText();
  for (const banned of ['predictive_forecast', 'passive_geofence', 'anti-herding', 'B2B', 'Simulator', 'seed_token', 'resort_id', 'snow_impact_minutes', 'undefined', 'NaN']) {
    expect(bodyText).not.toContain(banned);
  }

  // Admin link sits only in the footer; no B2B or simulator links exist.
  await expect(page.getByTestId('footer-admin-link')).toBeVisible();
  await expect(page.locator('header').getByRole('link', { name: /admin/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /b2b|simulator/i })).toHaveCount(0);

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
  await page.getByTestId('goal-balanced').click();
  await expect(page.getByTestId('goal-balanced')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();

  // Pin a lift and check the glance view.
  const pin = page.getByTestId('pin-armstrong-express');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  const pinned = await page.evaluate(() => JSON.parse(localStorage.getItem('vrtiq_pinned_lifts') || '[]'));
  expect(pinned).toContain('armstrong-express');
  await page.goto('/glance');
  await expect(page.getByTestId('glance-recommendation')).toBeVisible();
  await expect(page.getByTestId('glance-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('glance-lift-armstrong-express')).toContainText('Armstrong Express');
  await page.getByRole('link', { name: 'Board' }).click();
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();

  // Location settings can be reopened and closed.
  await page.getByTestId('location-settings').click();
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await page.getByRole('button', { name: 'Close location settings' }).click();
  await expect(page.getByTestId('privacy-modal')).toHaveCount(0);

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
  await context.setOffline(false);
  await expect(page.getByTestId('offline-indicator')).toHaveCount(0);
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
});

test('mobile layout and PWA readiness', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();
  await expect(page.getByTestId('snow-summary-alpental')).toBeVisible();
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  const manifestResponse = await page.request.get('/manifest.webmanifest');
  expect(manifestResponse.status()).toBe(200);
  const manifest = await manifestResponse.json();
  expect(manifest.short_name).toBe('vrtIQ');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  expect(manifest.icons.some((icon) => icon.sizes === '512x512')).toBe(true);

  const swReady = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const registration = await navigator.serviceWorker.ready;
    return Boolean(registration.active);
  });
  expect(swReady).toBe(true);
  await context.close();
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

  // Correct admin login shows app analytics, snow graph, and lift controls.
  await page.getByTestId('login-password').fill('vrtiq-demo-2026');
  await page.getByTestId('login-submit').click();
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
  const rider = await page.request.post('/api/v1/app/presence', {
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
  await expect(page.getByTestId('admin-lift-armstrong-express')).toContainText('Moving');
  await expect(page.getByTestId('admin-lift-armstrong-express')).not.toContainText('Status from phone motion');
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
  await expect(page.getByTestId('analytics-lift-dodge-ridge')).toBeVisible();
  await expect(page.getByTestId('lift-activity-dodge-ridge')).toHaveCount(0);
  await expect(page.getByTestId('snow-insight-empty')).toBeVisible();
  await expect(page.getByTestId('admin-today-outlook')).toContainText('No rider wait reports yet');

  // A stopped chair on an open lift sets the board status to On hold by itself.
  const stopped = await page.request.post('/api/v1/app/presence', {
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
  await expect(page.getByTestId('analytics-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('analytics-lift-dodge-ridge')).toHaveCount(0);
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
  await expect(page.getByTestId('admin-analytics')).toBeVisible();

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
  await page.getByTestId('admin-add-lift-name').fill('E2E Magic Carpet');
  await page.getByTestId('admin-add-lift-status').selectOption('open');
  await page.getByTestId('admin-add-lift-submit').click();
  await expect(page.getByTestId('admin-add-lift-form')).toHaveCount(0);
  await expect(page.getByTestId('admin-lifts')).toContainText('E2E Magic Carpet');
  await expect(page.getByTestId('admin-lifts')).toContainText('1 of 2 lifts open');
  await expect(page.locator('[data-testid^="admin-lift-"]').filter({ hasText: 'E2E Magic Carpet' })).toContainText('2 of 2 runs open');

  // The public board shows the new mountain and its open lift.
  await page.goto('/?resorts=e2e-peak');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('resort-section-e2e-peak')).toBeVisible();
  await expect(page.getByTestId('resort-section-e2e-peak')).toContainText('E2E Peak');
  await expect(page.getByTestId('lift-card-e2e-peak-e2e-magic-carpet')).toBeVisible();
  await expect(page.getByTestId('resort-avg-wait-e2e-peak')).toContainText('Average');
});

test('admin analytics is mobile friendly', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const now = Date.now();
  const rider = await page.request.post('/api/v1/app/presence', {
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
  await expect(page.getByTestId('admin-analytics')).toBeVisible();
  await expect(page.getByTestId('admin-usage-chart').locator('svg').first()).toBeVisible();
  await expect(page.getByTestId('admin-outliers')).toBeVisible();
  await page.getByTestId('analytics-lift-toggle-armstrong-express').click();
  await expect(page.getByTestId('lift-activity-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-activity-people-armstrong-express')).toContainText('Riding now');
  // Both add forms and the map editor fit on a phone screen without sideways scrolling.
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

test('voice settings: offline neural voice, device fallback, saved choice, and voice cue tests', async ({ page }) => {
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

  await page.goto('/');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  await expect(page.getByTestId('audio-toggle')).toContainText('Voice cues on');
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-panel')).toBeVisible();
  const voiceSelect = page.getByTestId('voice-select');
  await expect(voiceSelect).toBeVisible();
  // The bundled offline neural voice is first and default; English device voices follow.
  await expect(voiceSelect.locator('option')).toHaveCount(4);
  await expect(voiceSelect).toHaveValue('piper:en_US-john-medium');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('neural voice');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('offline');
  await expect(page.getByTestId('voice-cue-preview')).toContainText('next for a');

  // Test the next-lift cue with the real offline neural voice (Piper in a worker).
  await page.getByTestId('voice-test-next').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the next-lift cue', { timeout: 45_000 });
  const played = await page.evaluate(() => window.__playedAudio);
  expect(played).toHaveLength(1);
  expect(played[0]).toMatch(/^blob:/);
  expect(await page.evaluate(() => window.__spoken)).toHaveLength(0);
  await page.getByTestId('voice-stop').click();

  // Pick a device voice, test the no-open-lift cue, and check that choice is saved.
  await voiceSelect.selectOption('samantha');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_provider'))).toBe('browser');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_uri'))).toBe('samantha');
  await page.getByTestId('voice-test-no-lift').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the no-open-lift cue');
  let spoken = await page.evaluate(() => window.__spoken);
  expect(spoken[spoken.length - 1].text).toContain('No open lift meets your goal right now.');
  expect(spoken[spoken.length - 1].voice).toBe('samantha');
  await page.getByTestId('voice-stop').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Voice stopped');

  // A robotic-sounding device voice can be chosen, and the choice survives a reload.
  await voiceSelect.selectOption('espeak-en');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('Tip:');
  await page.reload();
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-select')).toHaveValue('espeak-en');

  // Switching back to the neural voice saves that choice too.
  await page.getByTestId('voice-select').selectOption('piper:en_US-john-medium');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_provider'))).toBe('piper');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_id'))).toBe('en_US-john-medium');
  await page.reload();
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-select')).toHaveValue('piper:en_US-john-medium');
  await page.getByTestId('voice-panel-close').click();
  await expect(page.getByTestId('voice-panel')).toHaveCount(0);
});

test('admin: edit and delete resorts and lifts, including geofences on the map', async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await signIn(page, 'admin@vrtiq.app', 'vrtiq-demo-2026');
  await expect(page.getByTestId('admin-analytics')).toBeVisible();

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

  // Edit the mountain fields and add a point to the mountain area on the map.
  await page.getByTestId('admin-edit-resort-toggle').click();
  await expect(page.getByTestId('admin-resort-editor')).toBeVisible();
  await expect(page.getByTestId('resort-map')).toBeVisible();
  await expect(page.getByTestId('resort-map-vertex-perimeter-0')).toBeVisible();
  await page.getByTestId('resort-map-add-perimeter-0').click();
  await expect(page.locator('[data-testid^="resort-map-vertex-perimeter-"]')).toHaveCount(9);
  await page.getByTestId('admin-resort-edit-region').fill('Map Test Range, WA');
  await page.getByTestId('admin-resort-edit-base').fill('3500');
  const resortSavePromise = page.waitForResponse((response) => response.url().includes('/api/v1/admin/resorts/map-edit-peak') && response.request().method() === 'PUT');
  await page.getByTestId('admin-resort-save').click();
  const resortSave = await resortSavePromise;
  expect(resortSave.status()).toBe(200);
  const resortSaved = await resortSave.json();
  expect(resortSaved.resort.region).toBe('Map Test Range, WA');
  expect(resortSaved.resort.base_elevation_ft).toBe(3500);
  expect(resortSaved.resort.perimeter_polygon.coordinates[0]).toHaveLength(10);
  await expect(page.getByTestId('admin-resort-editor')).toHaveCount(0);
  await expect(page.getByTestId('admin-notice')).toContainText('Mountain details saved');

  // Edit the lift fields, add a queue-zone point, and drag a chair-load point on the map.
  await page.getByTestId(`admin-edit-lift-${starterLift.id}`).click();
  await expect(page.getByTestId('admin-lift-editor')).toBeVisible();
  await expect(page.getByTestId('lift-map')).toBeVisible();
  await expect(page.getByTestId('lift-map-vertex-queue_entry_geofence-0')).toBeVisible();
  await page.getByTestId('lift-map-add-queue_entry_geofence-0').click();
  await expect(page.locator('[data-testid^="lift-map-vertex-queue_entry_geofence-"]')).toHaveCount(5);
  await page.getByTestId('lift-map-tab-chair_load_geofence').click();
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
  expect(liftSaved.queue_entry_geofence.coordinates[0]).toHaveLength(6);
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

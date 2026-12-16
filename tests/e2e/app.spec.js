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
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await signIn(page, 'operator@alpental.com', 'alpental-demo-2026');
  await expect(page.getByTestId('admin-resort-name')).toHaveText('Alpental');
  await expect(page.getByTestId('admin-resort-select')).toHaveCount(0);
  await expect(page.getByTestId('admin-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('admin-lift-dodge-ridge')).toHaveCount(0);
  await expect(page.getByTestId('analytics-lift-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('analytics-lift-dodge-ridge')).toHaveCount(0);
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
  // Both add forms fit on a phone screen without sideways scrolling.
  await page.getByTestId('admin-add-resort-toggle').click();
  await expect(page.getByTestId('admin-add-resort-form')).toBeVisible();
  await page.getByTestId('admin-add-lift-toggle').click();
  await expect(page.getByTestId('admin-add-lift-form')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await context.close();
});

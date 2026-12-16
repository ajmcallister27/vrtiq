import { test, expect } from '@playwright/test';

const PERIMETER_GEOJSON = JSON.stringify({
  type: 'Polygon',
  coordinates: [[[-120.91, 47.39], [-120.89, 47.39], [-120.89, 47.42], [-120.91, 47.42], [-120.91, 47.39]]],
});
const TOP_ZONE_GEOJSON = JSON.stringify({
  type: 'Polygon',
  coordinates: [[[-120.9005, 47.4115], [-120.8975, 47.4115], [-120.8975, 47.4135], [-120.9005, 47.4135], [-120.9005, 47.4115]]],
});

async function loginWithDemo(page, which) {
  await page.getByTestId(`demo-${which}`).click();
  await page.getByTestId('login-submit').click();
}

test('consumer board: privacy onboarding, comparison, snowboard mode, routing, glance, seed QR, and offline cache', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await expect(page.getByTestId('onboarding-enable')).toBeVisible();
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('privacy-modal')).toHaveCount(0);
  await expect(page.getByTestId('fallback-mode-chip')).toBeVisible();

  // Both launch resorts load immediately with lift cards and pre-trip comparison.
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();
  await expect(page.getByTestId('resort-section-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('comparison-banner')).toBeVisible();
  await expect(page.getByTestId('comparison-alpental')).toBeVisible();
  await expect(page.getByTestId('comparison-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('avg-wait-alpental')).toContainText('min');
  await expect(page.getByTestId('open-lifts-alpental')).toContainText('/');
  await expect(page.getByTestId('new-snow-alpental')).toContainText('in');
  await expect(page.getByTestId('avg-wait-snoqualmie-west')).toContainText('min');
  await expect(page.locator('[data-testid^="best-pick-"]')).toHaveCount(1);
  await expect(page.getByTestId('resort-chip-alpental')).toBeVisible();
  await expect(page.getByTestId('resort-chip-snoqualmie-west')).toBeVisible();
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-card-dodge-ridge')).toBeVisible();
  await expect(page.getByTestId('arrival-estimate-armstrong-express')).toContainText('Est. at bottom');
  await expect(page.getByTestId('provenance-armstrong-express')).toContainText(/Live|Blended|Forecasted/);
  await expect(page.getByRole('heading', { level: 2, name: 'Alpental', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Summit at Snoqualmie-West', exact: true })).toBeVisible();

  // Ski vs Snowboard toggle.
  await expect(page.getByTestId('lift-card-armstrong-express')).toHaveAttribute('data-snowboard-highlight', 'false');
  await expect(page.getByTestId('traverse-warning-international')).toHaveCount(0);
  await page.getByTestId('mode-snowboard').click();
  await expect(page.getByTestId('mode-snowboard')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lift-card-armstrong-express')).toHaveAttribute('data-snowboard-highlight', 'true');
  await expect(page.getByTestId('snowboard-friendly-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('traverse-warning-international')).toBeVisible();
  await expect(page.getByTestId('traverse-warning-international')).toContainText('Traverse warning');
  await page.getByTestId('mode-ski').click();
  await expect(page.getByTestId('traverse-warning-international')).toHaveCount(0);

  // Daily goal routing pills + recommendation.
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  await page.getByTestId('goal-most_vert').click();
  await expect(page.getByTestId('goal-most_vert')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  await page.getByTestId('goal-balanced').click();
  await expect(page.getByTestId('goal-balanced')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();

  // Pin a lift for threshold alerts and check the glance view.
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

  // Ski-school QR onboarding validates the token, strips the URL param, and shows the anonymous campaign banner.
  await page.goto('/?seed_token=ALP-SCHOOL-26');
  await expect(page.getByTestId('seed-session-banner')).toBeVisible();
  await expect(page.getByTestId('seed-session-banner')).toContainText('Alpental Ski School');
  await expect(page.getByTestId('seed-session-banner')).toContainText('ALP-SCHOOL-26');
  await expect(page).not.toHaveURL(/seed_token=/);

  // Board snapshot is cached in IndexedDB for dead zones.
  await expect(page.getByTestId('resort-section-alpental')).toBeVisible();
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

  // Offline mode uses the cached board, then recovers when the connection returns.
  await context.setOffline(true);
  await expect(page.getByTestId('offline-indicator')).toBeVisible();
  await expect(page.getByTestId('offline-indicator')).toContainText('Offline Mode');
  await expect(page.getByTestId('offline-indicator')).toContainText('Cached');
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await expect(page.getByTestId('lift-card-julies')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByTestId('offline-indicator')).toHaveCount(0);
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
});

test('simulator: geofence journey, airplane queue auto-sync, battery saver, staleness, and 100-rider stress test', async ({ page }) => {
  await page.goto('/simulator');
  await expect(page.getByTestId('sim-resort-select')).toHaveValue('alpental');
  await expect(page.getByTestId('sim-lift-select')).toHaveValue('armstrong-express');
  await expect(page.getByTestId('sim-state')).toHaveText('OUTSIDE_RESORT');

  // Onboarding & battery saver edge condition.
  await page.getByTestId('sim-onboarding-fallback').click();
  const slider = page.getByTestId('sim-battery-slider');
  await slider.focus();
  await slider.press('Home');
  await expect(page.getByTestId('sim-battery-value')).toHaveText('5%');
  await expect(page.getByTestId('sim-battery-status')).toBeVisible();
  await expect(page.getByTestId('sim-battery-status')).toContainText('Cold-Weather Battery Saver Active (<20%)');
  await slider.press('End');
  await expect(page.getByTestId('sim-battery-value')).toHaveText('100%');
  await expect(page.getByTestId('sim-battery-status')).toHaveCount(0);

  // Steps 1–3: perimeter entry auto-start, queue timer, walk-away false positive.
  await page.getByTestId('sim-step-perimeter').click();
  await expect(page.getByTestId('sim-state')).toHaveText('IN_RESORT');
  await page.getByTestId('sim-step-queue').click();
  await expect(page.getByTestId('sim-state')).toHaveText('IN_QUEUE');
  await page.getByTestId('sim-step-walkaway').click();
  await expect(page.getByTestId('sim-state')).toHaveText('IN_RESORT');
  const logAfterWalkaway = page.getByTestId('sim-event-log');
  await expect(logAfterWalkaway).toContainText('False positive discarded');

  // Airplane mode: step 4 queues the observation locally in IndexedDB.
  await page.getByTestId('sim-airplane-toggle').click();
  await expect(page.getByTestId('sim-network-status')).toContainText('Offline');
  await page.getByTestId('sim-step-board').click();
  await expect(page.getByTestId('sim-state')).toHaveText('RIDING_LIFT');
  await expect(page.getByTestId('sim-wait-result')).toContainText('queued (offline)');
  await expect(page.getByTestId('sim-pending-count')).toContainText('1 pending');
  const idbPending = await page.evaluate(async () => {
    const count = await new Promise((resolve, reject) => {
      const request = indexedDB.open('vrtiq-offline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction('pending_observations', 'readonly');
        const allRequest = tx.objectStore('pending_observations').getAll();
        allRequest.onsuccess = () => resolve(allRequest.result.length);
        allRequest.onerror = () => reject(allRequest.error);
      };
    });
    return count;
  });
  expect(idbPending).toBe(1);

  // Zero-PII payload preview: no user/device ids, IP, or raw coordinates.
  const preview = await page.getByTestId('sim-payload-preview').innerText();
  const previewPayload = JSON.parse(preview);
  expect(previewPayload.lift_id).toBe('armstrong-express');
  expect(previewPayload.source).toBe('simulator');
  expect(Object.keys(previewPayload).sort()).toEqual(['is_offline_backfill', 'lift_id', 'observed_at_utc', 'source', 'wait_seconds']);
  for (const forbidden of ['user_id', 'device_id', 'ip', 'lat', 'lng', 'latitude', 'longitude', 'raw_gps']) {
    expect(previewPayload).not.toHaveProperty(forbidden);
  }

  // Reconnect: pending observation auto-syncs to the ingest API.
  const [batchResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().includes('/api/v1/observations/batch') && response.request().method() === 'POST'),
    page.getByTestId('sim-airplane-toggle').click(),
  ]);
  expect(batchResponse.status()).toBe(200);
  await expect(page.getByTestId('sim-network-status')).toContainText('Online');
  await expect(page.getByTestId('sim-sync-message')).toContainText('Auto-sync complete: 1 observation flushed');
  await expect(page.getByTestId('sim-pending-count')).toContainText('0 pending');
  await expect(page.getByTestId('sim-event-log')).toContainText('Observation synced');

  // Step 5: top unload triggers next-run routing + helmet audio cue.
  await page.getByTestId('sim-step-top').click();
  await expect(page.getByTestId('sim-state')).toHaveText('SKIING_DOWNHILL');
  await expect(page.getByTestId('sim-route-result')).toBeVisible();
  await expect(page.getByTestId('sim-audio-cue')).toBeVisible();
  await expect(page.getByTestId('sim-audio-cue')).toContainText('Armstrong Express');
  await expect(page.getByTestId('sim-event-log')).toContainText('Next-run route');

  // 100-rider anti-herding stress test splits riders across multiple lifts.
  await page.getByTestId('sim-stress-button').click();
  await expect(page.getByTestId('sim-stress-result')).toBeVisible();
  const stressRows = page.locator('[data-testid^="stress-row-"]');
  await expect(stressRows).not.toHaveCount(0);
  await expect.poll(async () => stressRows.count()).toBeGreaterThanOrEqual(2);
  const rowTexts = await stressRows.allInnerTexts();
  const riderCounts = rowTexts.map((text) => Number((text.match(/(\d+)\s+riders/) || [])[1]));
  expect(riderCounts.every((value) => Number.isFinite(value) && value > 0 && value < 100)).toBe(true);
  expect(riderCounts.reduce((sum, value) => sum + value, 0)).toBe(100);

  // 16-minute fast-forward moves the selected lift from live/blended to predictive forecast.
  await page.getByTestId('sim-staleness-button').click();
  await expect(page.getByTestId('sim-staleness-result')).toBeVisible();
  await expect(page.getByTestId('sim-staleness-result')).toContainText('→ predictive_forecast');
});

test('admin wizard: create resort with drawn/pasted geofences, curves, QR seed, sponsor, RFID key, telemetry, and board visibility', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await loginWithDemo(page, 'super');
  await expect(page.getByTestId('new-resort-button')).toBeVisible();
  await expect(page.getByTestId('admin-resort-card-alpental')).toBeVisible();
  await expect(page.getByTestId('admin-resort-card-snoqualmie-west')).toBeVisible();

  await page.getByTestId('new-resort-button').click();
  await expect(page).toHaveURL(/\/admin\/resorts\/new$/);
  await expect(page.getByTestId('wizard-tab-form')).toHaveAttribute('aria-selected', 'true');

  // Resort basics + snow defaults.
  await page.getByTestId('resort-name').fill('Maple Ridge Test');
  await page.getByTestId('resort-id').fill('maple-ridge-test');
  await page.getByTestId('resort-region').fill('Cascade Test Range, WA');
  await page.getByTestId('resort-pass-tier').selectOption('mid_tier');
  await page.getByTestId('resort-new-snow').fill('7');
  await page.getByTestId('resort-base-depth').fill('52');
  await page.getByTestId('resort-surface').fill('Powder over packed base');

  // Paste perimeter GeoJSON, apply, and test a point-in-polygon click.
  await page.getByTestId('geojson-input').fill(PERIMETER_GEOJSON);
  await expect(page.getByTestId('geojson-validation')).toContainText('Valid Polygon');
  await page.getByTestId('map-apply-geojson').click();
  await expect(page.getByTestId('map-zone-tab-perimeter')).toBeVisible();

  // Invalid GeoJSON is flagged in real time before being corrected.
  await page.getByTestId('map-zone-tab-queue_entry_geofence').click();
  await page.getByTestId('geojson-input').fill('{"type":"Polygon","coordinates":[[[1,2],[3,4]]]}');
  await expect(page.getByTestId('geojson-validation')).toContainText('needs at least 3');
  await expect(page.getByTestId('map-apply-geojson')).toBeDisabled();

  // Starter shapes for the three lift zones, then refine the top zone with pasted GeoJSON.
  await page.getByTestId('fill-starter-zones').click();
  await expect(page.getByTestId('map-zone-tab-chair_load_geofence')).toContainText('Chair Load');
  await page.getByTestId('map-zone-tab-top_unload_geofence').click();
  await page.getByTestId('geojson-input').fill(TOP_ZONE_GEOJSON);
  await expect(page.getByTestId('geojson-validation')).toContainText('Valid Polygon');
  await page.getByTestId('map-apply-geojson').click();

  // Point-in-polygon tester: clicking the map center lands inside the perimeter.
  await page.getByTestId('map-zone-tab-perimeter').click();
  await page.getByTestId('map-test-toggle').click();
  const mapBox = await page.getByTestId('map-container').boundingBox();
  expect(mapBox).toBeTruthy();
  await page.mouse.click(mapBox.x + mapBox.width / 2, mapBox.y + mapBox.height / 2);
  await expect(page.getByTestId('map-test-result')).toBeVisible();
  await expect(page.getByTestId('map-test-result')).toContainText('Resort Perimeter: Inside');
  await page.getByTestId('map-test-toggle').click();

  // First lift.
  await page.getByTestId('lift-name').fill('Maple Express');
  await page.getByTestId('lift-capacity').fill('1900');
  await page.getByTestId('lift-vertical').fill('1200');
  await page.getByTestId('lift-ride-time').fill('6');
  await page.getByTestId('lift-active-runs').fill('3');
  await page.getByTestId('lift-total-runs').fill('4');
  await page.getByTestId('create-resort-submit').click();

  await expect(page).toHaveURL(/\/admin\/resorts\/maple-ridge-test$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Maple Ridge Test' })).toBeVisible();
  await expect(page.getByTestId('operations-tab')).toBeVisible();
  await expect(page.getByTestId('ops-row-maple-ridge-test-maple-express')).toContainText('Maple Express');

  // Live operations: snow update + wind-hold toggle.
  await page.getByTestId('snow-new').fill('9');
  await page.getByTestId('snow-update-submit').click();
  await expect(page.getByText(/Snow conditions updated/)).toBeVisible();
  await page.locator('[data-testid^="status-"][data-testid$="-wind_hold"]').first().click();
  await expect(page.getByTestId('ops-row-maple-ridge-test-maple-express')).toContainText('Wind Hold');
  await page.locator('[data-testid^="status-"][data-testid$="-open"]').first().click();
  await expect(page.getByTestId('ops-row-maple-ridge-test-maple-express')).toContainText('Open');

  // Lifts & geofences + historical curve configurator.
  await page.getByTestId('admin-tab-lifts').click();
  await expect(page.getByTestId('lifts-tab')).toBeVisible();
  await expect(page.getByTestId('lift-select-maple-ridge-test-maple-express')).toBeVisible();
  await expect(page.getByTestId('map-zone-tab-queue_entry_geofence')).toBeVisible();
  await expect(page.getByTestId('map-zone-tab-top_unload_geofence')).toBeVisible();
  await page.getByTestId('generate-default-curves').click();
  await expect.poll(async () => Number(await page.getByTestId('curve-input-12').inputValue())).toBeGreaterThan(0);
  await page.getByTestId('curve-day-weekend').click();
  await expect.poll(async () => Number(await page.getByTestId('curve-input-12').inputValue())).toBeGreaterThan(0);
  await page.getByTestId('curve-day-weekday').click();
  await page.getByTestId('curve-input-12').fill('18');
  await page.getByTestId('save-curves-button').click();
  await expect(page.getByText(/Saved 72 historical curve rows/)).toBeVisible();

  // Ski-school QR seed manager.
  await page.getByTestId('admin-tab-seeds').click();
  await expect(page.getByTestId('seeds-tab')).toBeVisible();
  await page.getByTestId('token-group-label').fill('Maple Ski School');
  await page.getByTestId('token-code').fill('MAPLE-SCHOOL-26');
  await page.getByTestId('create-token-submit').click();
  const seedCard = page.locator('[data-testid^="seed-token-"]').first();
  await expect(seedCard).toBeVisible();
  await expect(seedCard).toContainText('MAPLE-SCHOOL-26');
  await expect(seedCard).toContainText('Maple Ski School');
  await expect(page.locator('[data-testid^="qr-svg-"] svg')).toBeVisible();
  await expect(page.locator('[data-testid^="qr-card-"] a[download]')).toHaveCount(2);
  await expect(page.locator('[data-testid^="seed-lift-count-"]').first()).toContainText('Maple Express');
  await page.locator('[data-testid^="token-toggle-"]').first().click();
  await expect(seedCard).toContainText('Paused');
  await page.locator('[data-testid^="token-toggle-"]').first().click();
  await expect(seedCard).toContainText('Active');

  // Peak-hour sponsor manager.
  await page.getByTestId('admin-tab-sponsors').click();
  await expect(page.getByTestId('sponsors-tab')).toBeVisible();
  await page.getByTestId('sponsor-business-name').fill('Maple Lodge');
  await page.getByTestId('sponsor-headline').fill('Warm up with cocoa after the laps');
  await page.getByTestId('sponsor-offer').fill('$5 cocoa and fries from 11am–2pm');
  await page.getByTestId('sponsor-trigger').fill('15');
  await page.getByTestId('sponsor-start-hour').fill('0');
  await page.getByTestId('sponsor-end-hour').fill('23');
  await page.getByTestId('sponsor-submit').click();
  const sponsorRow = page.locator('[data-testid^="sponsor-row-"]').first();
  await expect(sponsorRow).toContainText('Maple Lodge');
  await expect(sponsorRow).toContainText('Warm up with cocoa after the laps');
  await expect(page.locator('[data-testid^="sponsor-impressions-"]').first()).toHaveText('0');
  await page.locator('[data-testid^="sponsor-toggle-"]').first().click();
  await expect(sponsorRow).toContainText('Paused');

  // Feed & RFID: rotate a scoped key shown once and test manual feed response.
  await page.getByTestId('admin-tab-feed').click();
  await expect(page.getByTestId('feed-tab')).toBeVisible();
  await page.getByTestId('rfid-rotate').click();
  await expect(page.getByTestId('rfid-key-value')).toBeVisible();
  await expect(page.getByTestId('rfid-key-value')).toHaveText(/^vrtiq_rfid_/);
  await page.getByTestId('feed-test').click();
  await expect(page.getByTestId('feed-test-result')).toBeVisible();

  // Telemetry & privacy audit proves zero PII columns persisted.
  await page.getByTestId('admin-tab-telemetry').click();
  await expect(page.getByTestId('telemetry-tab')).toBeVisible();
  await expect(page.getByTestId('telemetry-zero-pii')).toContainText('Zero-PII verified');
  await expect(page.getByTestId('telemetry-total-observations')).toBeVisible();

  // New resort appears on the public consumer board.
  await page.goto('/?resorts=maple-ridge-test');
  await expect(page.getByTestId('privacy-modal')).toBeVisible();
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('resort-section-maple-ridge-test')).toBeVisible();
  await expect(page.getByTestId('resort-section-maple-ridge-test')).toContainText('Maple Express');
});

test('RBAC: operator sees only the assigned resort in admin and B2B', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await loginWithDemo(page, 'operator');
  await expect(page.getByTestId('admin-resort-card-alpental')).toBeVisible();
  await expect(page.getByTestId('admin-resort-card-snoqualmie-west')).toHaveCount(0);
  await expect(page.getByTestId('new-resort-button')).toHaveCount(0);

  await page.goto('/admin/resorts/snoqualmie-west');
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
  await expect(page.getByTestId('login-form')).toHaveCount(0);

  await page.goto('/admin/resorts/alpental');
  await expect(page.getByRole('heading', { level: 1, name: 'Alpental' })).toBeVisible();
  await expect(page.getByTestId('admin-tab-operations')).toBeVisible();

  await page.goto('/b2b');
  await expect(page.getByTestId('b2b-dashboard')).toBeVisible();
  await expect(page.getByTestId('b2b-scoped-resort')).toContainText('Alpental');
  await expect(page.getByTestId('b2b-resort-select')).toHaveCount(0);
});

test('B2B dashboard: heatmap, staffing alerts, grooming priority, lodge surge, and resort switching', async ({ page }) => {
  await page.goto('/b2b');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await loginWithDemo(page, 'super');
  await expect(page.getByTestId('b2b-dashboard')).toBeVisible();
  await expect(page.getByTestId('heatmap-table')).toBeVisible();
  await expect(page.getByTestId('staffing-alerts')).toBeVisible();
  await expect(page.getByTestId('grooming-priority')).toBeVisible();
  await expect(page.getByTestId('lodge-surge')).toBeVisible();
  await expect(page.getByTestId('lodge-surge-message')).toHaveText(/.+/);
  await expect(page.locator('[data-testid^="lodge-hour-"]')).toHaveCount(4);
  await expect(page.locator('[data-testid^="grooming-row-"]').first()).toBeVisible();
  await expect(page.getByTestId('b2b-kpi-avg-wait')).toBeVisible();
  await expect(page.getByTestId('b2b-kpi-alerts')).toBeVisible();
  await expect(page.getByTestId('heatmap-row-armstrong-express')).toBeVisible();

  await page.getByTestId('b2b-resort-select').selectOption('snoqualmie-west');
  await expect(page.getByTestId('heatmap-row-dodge-ridge')).toBeVisible();
  await expect(page.getByTestId('heatmap-row-wildside')).toContainText('Wind Hold');
  await expect(page.getByTestId('heatmap-row-wildside')).toContainText('Closed');
  await expect(page.getByTestId('b2b-scoped-resort')).toHaveCount(0);
  await expect(page.getByTestId('lodge-hour-11')).toBeVisible();
  await page.getByTestId('b2b-refresh').click();
  await expect(page.getByTestId('b2b-refresh')).toBeEnabled();
});

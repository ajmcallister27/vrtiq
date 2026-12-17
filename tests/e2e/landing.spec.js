import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const landingRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../landing');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.woff2': 'font/woff2',
};

let server;
let baseUrl;

test.beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      const candidates = pathname.endsWith('/')
        ? [`${pathname}index.html`]
        : [pathname, `${pathname}/index.html`];
      let filePath = null;
      for (const candidate of candidates) {
        const resolved = path.resolve(landingRoot, `.${candidate}`);
        if (!resolved.startsWith(landingRoot)) continue;
        try {
          const stat = await fs.stat(resolved);
          if (stat.isFile()) { filePath = resolved; break; }
        } catch { /* try the next candidate */ }
      }
      if (!filePath) throw new Error('Not found');
      const body = await fs.readFile(filePath);
      res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      try {
        // GitHub Pages serves landing/404.html for unknown paths. The page has
        // its own noindex content and still redirects old app bookmarks.
        const fallback = await fs.readFile(path.join(landingRoot, '404.html'));
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fallback);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
      }
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const SUMMARY = {
  generated_at: '2026-12-16T23:30:00.000Z',
  best_pick_resort_id: 'alpental',
  resorts: [
    {
      id: 'alpental',
      name: 'Alpental',
      avg_wait_minutes: 12,
      open_lifts_count: 4,
      total_lifts_count: 5,
      new_snow_24h_inches: 6,
      best_lift: { id: 'armstrong-express', name: 'Armstrong Express', wait_minutes: 9, data_mode: 'live' },
      updated_at: '2026-12-16T23:29:50.000Z',
    },
    {
      id: 'snoqualmie-west',
      name: 'Summit at Snoqualmie-West',
      avg_wait_minutes: null,
      open_lifts_count: 0,
      total_lifts_count: 5,
      new_snow_24h_inches: 1.5,
      best_lift: null,
      updated_at: '2026-12-16T23:29:50.000Z',
    },
  ],
};

test('landing page shows lift-line photos, app screenshots, live data, and the app link', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  let summaryCalls = 0;
  let sessionCalls = 0;
  const summaryTokens = [];
  await page.route('**/api/v1/app/session', async (route) => {
    sessionCalls += 1;
    await route.fulfill({ json: { token: 'landing-app-token', expires_in: 1800 } });
  });
  await page.route('**/api/v1/widget/summary', async (route) => {
    summaryCalls += 1;
    summaryTokens.push(route.request().headers()['x-vrtiq-app-token']);
    await route.fulfill({ json: SUMMARY });
  });

  await page.goto(`${baseUrl}/`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('20-minute line');
  await expect(page.getByTestId('landing-open-app')).toHaveAttribute('href', '/app/');
  await expect(page.getByTestId('landing-open-app')).toContainText('Open vrtIQ free');
  await expect(page.getByTestId('landing-open-app-bottom')).toHaveAttribute('href', '/app/');
  await expect(page.getByTestId('landing-nav-open-app')).toHaveAttribute('href', '/app/');
  await expect(page.locator('footer').getByRole('link', { name: 'Open the app' })).toHaveAttribute('href', '/app/');
  await expect(page.locator('footer').getByRole('link', { name: 'Mountain staff' })).toHaveAttribute('href', '/app/admin');
  await expect(page.locator('body')).toContainText('vrtiq.com/app');
  await expect(page.locator('body')).toContainText('Kokoro neural voices');
  await expect(page.locator('body')).toContainText('At a glance');
  await expect(page.locator('body')).not.toContainText('ElevenLabs');
  await expect(page.locator('body')).not.toContainText('Piper');
  await expect(page.locator('body')).not.toContainText('Glance view');
  await expect(page.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy.html');

  // Lift-line photos and real app screenshots all load.
  const images = await page.locator('img').evaluateAll((nodes) => nodes.map((img) => ({
    src: img.getAttribute('src'),
    complete: img.complete,
    width: img.naturalWidth,
    alt: img.getAttribute('alt') || '',
  })));
  for (const src of ['/assets/lift-line-hero.webp', '/assets/lift-line-crowd.webp', '/assets/app-board-wide.webp', '/assets/app-board-phone.webp', '/assets/app-glance-phone.webp', '/assets/app-voice-panel.webp']) {
    expect(images.some((image) => image.src === src)).toBe(true);
  }
  // Scroll each lazy image into view so the browser fetches it, then check
  // that every image (including the footer logo) finished loading.
  const lazyImages = page.locator('img[loading="lazy"]');
  for (let index = 0; index < await lazyImages.count(); index += 1) {
    await lazyImages.nth(index).scrollIntoViewIfNeeded();
  }
  await page.locator('footer').scrollIntoViewIfNeeded();
  await expect.poll(async () => page.locator('img').evaluateAll((nodes) => nodes.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
  const crowdAlt = images.find((image) => image.src === '/assets/lift-line-crowd.webp').alt;
  expect(crowdAlt).toMatch(/ski|snowboard|lift line/i);

  // Live data cards show open and closed mountains with honest values.
  await expect(page.getByTestId('landing-live-resort')).toHaveCount(2);
  const cards = page.getByTestId('landing-live-resort');
  await expect(cards.nth(0)).toContainText('Alpental');
  await expect(cards.nth(0)).toContainText('Best pick now');
  await expect(cards.nth(0)).toContainText('Open now');
  await expect(cards.nth(0)).toContainText('12 min');
  await expect(cards.nth(0)).toContainText('4 of 5');
  await expect(cards.nth(0)).toContainText('6 in');
  await expect(cards.nth(0)).toContainText('Best right now: Armstrong Express · 9 min');
  await expect(cards.nth(1)).toContainText('Summit at Snoqualmie-West');
  await expect(cards.nth(1)).toContainText('No open lifts');
  await expect(cards.nth(1)).toContainText('0 of 5');
  await expect(cards.nth(1)).toContainText('1.5 in');
  await expect(page.getByTestId('landing-live-updated')).toContainText('Live · updated');
  expect(summaryCalls).toBe(1);
  expect(sessionCalls).toBe(1);
  expect(summaryTokens[0]).toBe('landing-app-token');
  await page.getByTestId('landing-live-refresh').click();
  await expect.poll(() => summaryCalls).toBe(2);
  expect(sessionCalls).toBe(1);
  expect(summaryTokens[1]).toBe('landing-app-token');

  // No uncaught script errors; the landing page does not register a service worker.
  expect(pageErrors).toEqual([]);
  const registrationCount = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return 0;
    return (await navigator.serviceWorker.getRegistrations()).length;
  });
  expect(registrationCount).toBe(0);
});

test('landing device lab runs the real app in iPhone and Android phone frames', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const apiRequests = [];
  const heavyVoiceRequests = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/voice/') || /kokoroWorker-/.test(url)) heavyVoiceRequests.push(url);
  });
  const board = {
    generated_at: '2026-12-16T23:30:00.000Z',
    best_pick_resort_id: 'alpental',
    resorts: [{
      id: 'alpental', name: 'Alpental', region: 'Washington', pass_tier: 'ikon',
      local_hour: 9, snow: null,
      summary: { open_lifts_count: 4, total_lifts_count: 5, avg_wait_minutes: 12 },
      lifts: [],
    }],
  };
  const recommendation = {
    resort_id: 'alpental', resort_name: 'Alpental', goal: 'balanced',
    primary: {
      lift_id: 'armstrong-express', lift_name: 'Armstrong Express', resort_id: 'alpental',
      resort_name: 'Alpental', predicted_arrival_wait_minutes: 9, displayed_wait_minutes: 9,
      reason: 'Open lifts with the best mix.',
    },
    message: '',
  };
  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    apiRequests.push(url);
    if (url.includes('/app/session')) return route.fulfill({ json: { token: 'device-app-token', expires_in: 1800 } });
    if (url.includes('/routing/recommend')) return route.fulfill({ json: recommendation });
    if (url.includes('/board')) return route.fulfill({ json: board });
    if (url.includes('/resorts')) return route.fulfill({ json: { resorts: [] } });
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/v1/widget/summary', (route) => route.fulfill({ json: SUMMARY }));

  await page.goto(`${baseUrl}/`);
  const lab = page.getByTestId('device-lab');
  await lab.scrollIntoViewIfNeeded();
  await expect(lab).toBeVisible();
  await expect(page.getByTestId('device-lab-meta')).toContainText('iPhone 15 Pro');
  await expect(page.getByTestId('device-lab-meta')).toContainText('393 × 852');
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-platform', 'ios');
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-cutout', 'island');
  await expect(page.getByTestId('device-launch')).toBeVisible();
  // The app is not loaded until the visitor asks for it.
  await expect(page.getByTestId('device-lab-frame')).toBeHidden();
  expect(apiRequests.some((url) => url.includes('/routing/recommend'))).toBe(false);

  // Switch to an Android phone before launching.
  await page.getByTestId('device-option-pixel-8').click();
  await expect(page.getByTestId('device-lab-meta')).toContainText('Pixel 8');
  await expect(page.getByTestId('device-lab-meta')).toContainText('412 × 915');
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-platform', 'android');
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-cutout', 'punch');

  await page.getByTestId('device-launch').click();
  const frame = page.frameLocator('[data-testid="device-lab-frame"]');
  await expect(page.getByTestId('device-lab-frame')).toBeVisible();
  await expect(frame.getByTestId('glance-recommendation')).toBeVisible({ timeout: 20_000 });
  await expect(frame.getByTestId('glance-recommendation-lift')).toHaveText('Armstrong Express');
  await expect(frame.getByTestId('privacy-modal')).toHaveCount(0);
  expect(apiRequests.some((url) => url.includes('/app/presence'))).toBe(false);
  // Preview mode skips the large neural voice download and worker.
  expect(heavyVoiceRequests).toEqual([]);

  // Parent controls change the real app inside the frame.
  await page.getByTestId('device-theme-dark').click();
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => frame.locator('html').evaluate((node) => node.classList.contains('dark'))).toBe(true);
  await page.getByTestId('device-toggle-battery').click();
  await expect(frame.getByTestId('glance-battery-saver')).toBeVisible();
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-battery-saver', 'true');
  await page.getByTestId('device-toggle-offline').click();
  await expect(frame.getByTestId('glance-offline')).toBeVisible();
  await expect(page.getByTestId('device-toggle-offline')).toHaveAttribute('aria-pressed', 'true');

  // A control inside the app reports back to the phone frame.
  await frame.getByTestId('theme-toggle').click();
  await expect.poll(() => frame.locator('html').evaluate((node) => node.classList.contains('dark'))).toBe(false);
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByTestId('device-theme-light')).toHaveAttribute('aria-pressed', 'true');

  // Switch to a compact iPhone while the app is running.
  await page.getByTestId('device-option-iphone-se').click();
  await expect(page.getByTestId('device-lab-meta')).toContainText('iPhone SE');
  await expect(page.getByTestId('device-lab-meta')).toContainText('375 × 667');
  await expect(page.getByTestId('device-shell')).toHaveAttribute('data-home-button', 'true');
  await expect(frame.getByTestId('glance-offline')).toBeVisible();

  // Reset returns the demo to a clean light, online state.
  await page.getByTestId('device-reset').click();
  await expect(page.getByTestId('device-theme-light')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('device-toggle-offline')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('device-toggle-battery')).toHaveAttribute('aria-pressed', 'false');
  await expect(frame.getByTestId('glance-recommendation')).toBeVisible({ timeout: 20_000 });
  await expect(frame.getByTestId('privacy-modal')).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});

test('landing page fits phones and recovers when live data fails', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  let fail = true;
  await page.route('**/api/v1/app/session', (route) => route.fulfill({ json: { token: 'retry-app-token', expires_in: 1800 } }));
  await page.route('**/api/v1/widget/summary', async (route) => {
    if (fail) await route.abort();
    else await route.fulfill({ json: SUMMARY });
  });
  await page.goto(`${baseUrl}/`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('20-minute line');
  await expect(page.getByTestId('landing-open-app')).toBeVisible();
  await expect(page.getByTestId('landing-live-error')).toContainText('Live data is taking a break right now');
  await expect(page.getByTestId('landing-live-updated')).toContainText('offline');

  fail = false;
  await page.getByTestId('landing-live-retry').click();
  await expect(page.getByTestId('landing-live-resort')).toHaveCount(2);
  await expect(page.getByTestId('landing-live-updated')).toContainText('Live · updated');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByTestId('landing-open-app-bottom').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('landing-open-app-bottom')).toBeVisible();
  const overflowAfterScroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflowAfterScroll).toBeLessThanOrEqual(1);
  await context.close();
});

test('/app/ serves the built app, keeps its worker and offline cache, and old paths redirect', async ({ page }) => {
  // Do not download the neural voice preload in this routing test.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Worker', { value: undefined, configurable: true });
  });
  await page.route('https://vrtiq.onrender.com/api/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/app/session')) return route.fulfill({ json: { token: 'app-shell-token', expires_in: 1800 } });
    if (url.includes('/auth/me')) return route.fulfill({ status: 401, json: { error: 'Not signed in.' } });
    if (url.includes('/board') || url.includes('/resorts')) return route.fulfill({ json: { resorts: [], generated_at: new Date().toISOString() } });
    if (url.includes('/tracking/zones')) return route.fulfill({ json: { resorts: [], lifts: [] } });
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/v1/app/session', (route) => route.fulfill({ json: { token: 'landing-shell-token', expires_in: 1800 } }));
  await page.route('**/api/v1/widget/summary', (route) => route.fulfill({ json: SUMMARY }));

  await page.goto(`${baseUrl}/app/`);
  await expect(page).toHaveTitle(/vrtIQ/);
  await expect(page.getByTestId('landing-page')).toHaveCount(0);
  await expect(page.locator('#root')).not.toBeEmpty();
  const manifest = await page.evaluate(async () => (await fetch('/app/manifest.webmanifest')).json());
  expect(manifest.scope).toBe('/app/');
  expect(manifest.start_url).toBe('/app/');
  // The public precache keeps fonts and leaves the big voice worker and admin
  // chart bundle out of the first install.
  const swText = await page.evaluate(async () => (await fetch('/app/sw.js')).text());
  expect(swText).toMatch(/url:"assets\/[^"]+\.woff2"/);
  expect(swText).not.toContain('url:"assets/kokoroWorker-');
  expect(swText).not.toContain('url:"assets/Admin-');
  const scope = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return new URL(registration.scope).pathname;
  });
  expect(scope).toBe('/app/');

  // Seed the offline voice cache. Visiting the landing page must keep it and
  // must keep the /app/ worker registered.
  await page.evaluate(async () => {
    const cache = await caches.open('vrtiq-voice-assets-v1');
    await cache.put('https://vrtiq.com/app/voice/test.txt', new Response('voice'));
  });
  await page.goto(`${baseUrl}/`);
  await expect(page.getByTestId('landing-page')).toBeVisible();
  await expect(page.getByTestId('landing-live-resort')).toHaveCount(2);
  await expect.poll(async () => page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    const keys = await caches.keys();
    return registrations.some((registration) => new URL(registration.scope).pathname === '/app/')
      && keys.includes('vrtiq-voice-assets-v1');
  })).toBe(true);

  // Old bookmarks still go to the app.
  await page.goto(`${baseUrl}/admin`);
  await expect(page).toHaveURL(/\/app\/admin$/);
  await expect(page.getByTestId('login-form')).toBeVisible();
});

test('privacy page is readable on a phone', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/privacy.html`);
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
  await expect(page.getByText('Effective December 17, 2026')).toBeVisible();
  await expect(page.locator('main')).toContainText('Raw GPS coordinates');
  await expect(page.locator('main')).toContainText('Contact form');
  await expect(page.locator('main')).toContainText('run fully on your device');
  await expect(page.locator('main')).toContainText('Allow all the time');
  await expect(page.locator('body')).not.toContainText('ElevenLabs');
  await expect(page.locator('main a[href="/contact.html"]')).toHaveCount(2);
  await expect(page.locator('footer').getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact.html');
  await expect(page.locator('body')).not.toContainText('dev@vrtiq.app');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await context.close();
});

test('contact page sends messages and shows success and error states', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const requests = [];
  let failNext = false;
  await page.route('**/api/v1/contact', async (route) => {
    requests.push({ method: route.request().method(), body: route.request().postDataJSON() });
    if (failNext) {
      await route.fulfill({ status: 429, json: { error: 'Too many messages. Please wait a few minutes and try again.' } });
      return;
    }
    await route.fulfill({ status: 201, json: { ok: true, message: 'Thanks. Your message was sent to the vrtIQ team.' } });
  });
  await page.route('**/api/v1/widget/summary', (route) => route.fulfill({ json: SUMMARY }));

  await page.goto(`${baseUrl}/contact.html`);
  await expect(page.getByRole('heading', { level: 1, name: 'Send us a message.' })).toBeVisible();
  await page.getByTestId('contact-name').fill('Mia Rider');
  await page.getByTestId('contact-email').fill('mia@example.com');
  await page.getByTestId('contact-message').fill('Please add Crystal Mountain.');
  await page.getByTestId('contact-submit').click();
  await expect(page.getByTestId('contact-status')).toContainText('Thanks. Your message was sent to the vrtIQ team.');
  expect(requests).toHaveLength(1);
  expect(requests[0].method).toBe('POST');
  expect(requests[0].body).toEqual({
    name: 'Mia Rider',
    email: 'mia@example.com',
    message: 'Please add Crystal Mountain.',
    website: '',
  });
  await expect(page.getByTestId('contact-name')).toHaveValue('');
  await expect(page.getByTestId('contact-message')).toHaveValue('');

  failNext = true;
  await page.getByTestId('contact-name').fill('Mia Rider');
  await page.getByTestId('contact-email').fill('mia@example.com');
  await page.getByTestId('contact-message').fill('Second message.');
  await page.getByTestId('contact-submit').click();
  await expect(page.getByTestId('contact-status')).toContainText('Too many messages');
  await expect(page.getByTestId('contact-name')).toHaveValue('Mia Rider');
  const contactOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(contactOverflow).toBeLessThanOrEqual(1);

  // Landing footer links to the contact form, not an email address.
  await page.goto(`${baseUrl}/`);
  await expect(page.locator('footer').getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact.html');
  await expect(page.locator('body')).not.toContainText('dev@vrtiq.app');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await context.close();
});

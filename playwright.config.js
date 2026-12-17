// Playwright config: local test server, browser settings, and build step.

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    // Use full Chromium in new headless mode. The stripped headless shell can
    // drop text input in React controlled fields on recent Chromium builds.
    channel: 'chromium',
    baseURL: 'http://127.0.0.1:3100',
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'rm -f data/e2e.db data/e2e.db-wal data/e2e.db-shm && npm run build && npm run build:landing && PORT=3100 DATABASE_PATH=./data/e2e.db JWT_SECRET=e2e-secret AUTO_SEED=true SNOW_API_DISABLED=true node backend/server/index.js',
    url: 'http://127.0.0.1:3100/health/ready',
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});

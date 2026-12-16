import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// The existing Render service uses `backend` as its root directory and runs
// `npm ci ; npm run generate` during build. Install the real root workspace's
// production dependencies so `../server/index.js` can run from the repo root.
console.log('[vrtiq] installing root production dependencies for the Render service...');
execFileSync('npm', ['ci', '--omit=dev'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' },
});

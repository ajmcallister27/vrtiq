// Builds the React app for https://vrtiq.com/app/ and copies it into landing/app.
// GitHub Pages then publishes both the landing page at / and the app at /app/.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist-landing');
const targetDir = path.join(root, 'landing', 'app');

rmSync(outDir, { recursive: true, force: true });
rmSync(targetDir, { recursive: true, force: true });

const env = {
  ...process.env,
  VITE_APP_BASE: '/app/',
  VITE_API_BASE_URL: process.env.VITE_API_BASE_URL || 'https://vrtiq.onrender.com/api/v1',
};

const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const result = spawnSync(process.execPath, [viteBin, 'build', '--outDir', 'dist-landing', '--emptyOutDir'], {
  cwd: root,
  env,
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

mkdirSync(targetDir, { recursive: true });
cpSync(outDir, targetDir, { recursive: true });

// GitHub Pages serves index.html for directory paths, so make a copy for each
// client-side route. Unknown paths fall back to landing/app.js and go to /app/.
for (const route of ['lifts', 'privacy', 'contact', 'glance', 'admin', 'admin/analytics', 'admin/contact', 'admin/accounts', 'login']) {
  const dir = path.join(targetDir, route);
  mkdirSync(dir, { recursive: true });
  cpSync(path.join(targetDir, 'index.html'), path.join(dir, 'index.html'));
}

console.log('Built app at /app/ into landing/app');

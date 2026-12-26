// Builds the web assets for the Android and iOS shells. Native WebViews load
// the bundle from the device, so the app needs the full Render API URL.
import { spawnSync } from 'node:child_process';

const env = {
  ...process.env,
  VITE_API_BASE_URL: process.env.VITE_API_BASE_URL || 'https://vrtiq.onrender.com/api/v1',
  VITE_API_BACKUP_URL: process.env.VITE_API_BACKUP_URL || 'https://vrtiq-api.vrtiq-backup.workers.dev/api/v1',
};
const npmCommand = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(npmCommand, ['vite', 'build'], {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);

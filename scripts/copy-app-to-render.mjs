// Copies the built web app into backend/dist so the Render web service can
// serve the app from the same origin as the API (https://vrtiq.onrender.com).
// The public app at https://vrtiq.com/app/ is built separately with
// npm run build:landing for GitHub Pages.
// Run with: npm run build:render
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const source = path.join(root, 'dist');
const target = path.join(root, 'backend', 'dist');

if (!fs.existsSync(path.join(source, 'index.html'))) {
  console.error('Missing dist/index.html. Run "npm run build" first.');
  process.exit(1);
}

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.cpSync(source, target, { recursive: true });
console.log('Copied dist/ to backend/dist/ for Render.');

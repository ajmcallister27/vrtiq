// Builds the static content, the React app for https://vrtiq.com/app/, and
// copies the app into landing/app. GitHub Pages then publishes:
//   /            landing page (landing/index.html)
//   /blog/, local guide pages, feeds, sitemap, robots, 404.html
//   /app/        the built React app with route copies for hard refreshes
// Internal docs, OpenAPI, and API client keys are never copied to landing/.
//
// Run with: npm run build:landing
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist-landing');
const targetDir = path.join(root, 'landing', 'app');
const appOrigin = 'https://vrtiq.com';

// ---------------------------------------------------------------------------
// 1. Static content: blog, local guides, private docs, sitemap, robots, RSS, 404
// ---------------------------------------------------------------------------

const contentScript = path.join(root, 'scripts', 'build-content.mjs');
const contentResult = spawnSync(process.execPath, [contentScript], { cwd: root, stdio: 'inherit' });
if (contentResult.error) throw contentResult.error;
if (contentResult.status !== 0) process.exit(contentResult.status ?? 1);

// ---------------------------------------------------------------------------
// 2. React app bundle with base /app/
// ---------------------------------------------------------------------------

rmSync(outDir, { recursive: true, force: true });
rmSync(targetDir, { recursive: true, force: true });

const env = {
  ...process.env,
  VITE_APP_BASE: '/app/',
  VITE_API_BASE_URL: process.env.VITE_API_BASE_URL || 'https://vrtiq.onrender.com/api/v1',
  VITE_API_BACKUP_URL: process.env.VITE_API_BACKUP_URL || 'https://vrtiq-api.vrtiq-backup.workers.dev/api/v1',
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

// ---------------------------------------------------------------------------
// 3. Route copies with their own titles, canonicals, and robots rules
// ---------------------------------------------------------------------------

const INDEXABLE = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
const NOINDEX_FOLLOW = 'noindex, follow';
const NOINDEX_NOFOLLOW = 'noindex, nofollow';

const routeSeo = {
  lifts: {
    title: 'Lift times & controls — vrtIQ',
    description: 'Compare live lift waits, forecasts, snow, and next-lift controls for your mountains in vrtIQ.',
    robots: NOINDEX_FOLLOW,
    canonical: null,
  },
  glance: {
    title: 'At a glance — vrtIQ',
    description: 'The simple vrtIQ home screen with the best lift now and your pinned lifts.',
    robots: NOINDEX_FOLLOW,
    canonical: null,
  },
  rides: {
    title: 'My rides — vrtIQ',
    description: 'See the lift you are on now and your private log of rides, wait times, and elevation estimates.',
    robots: NOINDEX_FOLLOW,
    canonical: null,
  },
  privacy: {
    title: 'Privacy Policy — vrtIQ',
    description: 'How vrtIQ handles location, motion, wait reports, and voice data.',
    robots: NOINDEX_FOLLOW,
    canonical: `${appOrigin}/privacy.html`,
  },
  contact: {
    title: 'Contact — vrtIQ',
    description: 'Send a message to the vrtIQ team.',
    robots: NOINDEX_FOLLOW,
    canonical: `${appOrigin}/contact.html`,
  },
  admin: {
    title: 'Mountain staff — vrtIQ',
    description: 'Staff sign-in for mountain and lift management.',
    robots: NOINDEX_NOFOLLOW,
    canonical: null,
  },
  'admin/analytics': {
    title: 'Analytics — vrtIQ mountain staff',
    description: 'App use, prediction accuracy, and live rider analytics for mountain staff.',
    robots: NOINDEX_NOFOLLOW,
    canonical: null,
  },
  'admin/contact': {
    title: 'Contact messages — vrtIQ mountain staff',
    description: 'Contact form messages for super admins.',
    robots: NOINDEX_NOFOLLOW,
    canonical: null,
  },
  'admin/accounts': {
    title: 'Admin accounts — vrtIQ mountain staff',
    description: 'Staff account and API client management for super admins.',
    robots: NOINDEX_NOFOLLOW,
    canonical: null,
  },
  'admin/docs': {
    title: 'Docs & API — vrtIQ mountain staff',
    description: 'Internal documentation and API details for super admins.',
    robots: NOINDEX_NOFOLLOW,
    canonical: null,
  },
  login: {
    title: 'Staff sign in — vrtIQ',
    description: 'Sign in to manage mountains and lifts.',
    robots: NOINDEX_NOFOLLOW,
    canonical: null,
  },
};

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Replace the main head tags in the built index.html for one client route. */
function applyRouteSeo(html, seo) {
  const title = escapeAttribute(seo.title);
  const description = escapeAttribute(seo.description);
  let next = html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${description}" />`)
    .replace(/<meta name="robots" content="[^"]*" \/>/, `<meta name="robots" content="${seo.robots}" />`)
    .replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${title}" />`)
    .replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${description}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${description}" />`);
  if (seo.canonical) {
    const canonical = escapeAttribute(seo.canonical);
    next = next
      .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${canonical}" />`)
      .replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${canonical}" />`);
  } else {
    next = next
      .replace(/\s*<link rel="canonical" href="[^"]*" \/>/, '')
      .replace(/\s*<meta property="og:url" content="[^"]*" \/>/, '');
  }
  return next;
}

const baseHtml = readFileSync(path.join(targetDir, 'index.html'), 'utf8');
for (const [route, seo] of Object.entries(routeSeo)) {
  const dir = path.join(targetDir, route);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'index.html'), applyRouteSeo(baseHtml, seo));
}

console.log('Built static content and the app at /app/ (with route pages) into landing/');

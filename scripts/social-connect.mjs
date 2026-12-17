// One-time Meta login helper for the daily social poster.
//
// Opens Facebook Login in your browser, asks for the Page and Instagram
// publishing permissions, then writes .env.social (gitignored) with the Page
// id, Page access token, and linked Instagram business account id. You log in
// once; scripts/social.mjs handles the daily posts from then on.
//
// Usage:
//   META_APP_ID=... META_APP_SECRET=... npm run social:connect
//   (or put META_APP_ID and META_APP_SECRET in .env.social first)
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { loadEnvFile, parseEnvFile } from './social-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env.social');
const existing = loadEnvFile(envFile);
const config = JSON.parse(readFileSync(path.join(root, 'marketing', 'config.json'), 'utf8'));
const GRAPH_VERSION = process.env.GRAPH_API_VERSION || config.graphApiVersion || 'v27.0';
const APP_ID = process.env.META_APP_ID;
const APP_SECRET = process.env.META_APP_SECRET;
const REDIRECT_URI = process.env.META_REDIRECT_URI || 'http://localhost:8787/callback';
const SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
];
const noOpen = process.argv.includes('--no-open');

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

if (!APP_ID || !APP_SECRET) {
  fail(`META_APP_ID and META_APP_SECRET are required.

1. Create a Meta app at https://developers.facebook.com/apps/ (see marketing/META_SETUP.md).
2. Add META_APP_ID and META_APP_SECRET to .env.social, or set them in your shell.
3. Add this exact redirect URI to the Meta app's Facebook Login settings:
   ${REDIRECT_URI}
4. Run npm run social:connect again.`);
}

const redirect = new URL(REDIRECT_URI);
const port = Number(redirect.port || (redirect.protocol === 'https:' ? 443 : 80));
const state = randomBytes(16).toString('hex');

function buildLoginUrl() {
  const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  url.searchParams.set('client_id', APP_ID);
  url.searchParams.set('redirect_uri', REDIRECT_URI);
  url.searchParams.set('state', state);
  url.searchParams.set('scope', SCOPES.join(','));
  url.searchParams.set('response_type', 'code');
  return url.toString();
}

function openBrowser(url) {
  if (noOpen) return;
  const command = process.platform === 'darwin'
    ? ['open', [url]]
    : process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(command[0], command[1], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* the URL is printed, so opening the browser is optional */ }
}

function waitForCallback() {
  return new Promise((resolve, reject) => {
    let settled = false;
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== redirect.pathname) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const finish = (status, title, message) => {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui;padding:40px;max-width:620px;margin:auto"><h1>${title}</h1><p>${message}</p></body>`);
      };
      const error = url.searchParams.get('error_description') || url.searchParams.get('error');
      if (error) {
        finish(400, 'Connection failed', 'Meta did not approve the login. Check the terminal and try again.');
        if (!settled) { settled = true; server.close(); reject(new Error(`Meta login failed: ${error}`)); }
        return;
      }
      if (url.searchParams.get('state') !== state) {
        finish(400, 'State mismatch', 'Close this tab and run the connect command again.');
        return;
      }
      const code = url.searchParams.get('code');
      if (!code) {
        finish(400, 'Missing code', 'Meta did not return an authorization code.');
        return;
      }
      finish(200, 'Login received', 'vrtIQ is finishing the connection. Check your terminal for the result; you can close this tab after it says Connected.');
      if (!settled) { settled = true; clearTimeout(timer); server.close(); resolve(code); }
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      server.close();
      reject(new Error('Timed out waiting for Meta login (10 minutes). Run npm run social:connect again.'));
    }, 10 * 60 * 1000);
    server.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Could not listen on ${redirect.host}: ${error.message}`));
    });
    server.listen(port, redirect.hostname || '127.0.0.1');
  });
}

async function graphGet(endpoint, params) {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${endpoint}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) {
    throw new Error(`Meta API error${data?.error?.code ? ` ${data.error.code}` : ` ${response.status}`}: ${data?.error?.message || response.statusText}`);
  }
  return data;
}

async function exchangeCode(code) {
  const shortLived = await graphGet('oauth/access_token', {
    client_id: APP_ID,
    client_secret: APP_SECRET,
    redirect_uri: REDIRECT_URI,
    code,
  });
  if (!shortLived?.access_token) throw new Error('Meta did not return a user access token.');
  try {
    const longLived = await graphGet('oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: APP_ID,
      client_secret: APP_SECRET,
      fb_exchange_token: shortLived.access_token,
    });
    return longLived?.access_token || shortLived.access_token;
  } catch (error) {
    console.warn(`Could not extend the user token (${error.message}). Page tokens from this login may expire in hours instead of staying long-lived.`);
    return shortLived.access_token;
  }
}

async function choosePage(pages) {
  if (pages.length === 1) return pages[0];
  const preferred = process.env.META_PAGE_ID;
  if (preferred) {
    const match = pages.find((page) => page.id === preferred);
    if (match) return match;
    console.warn(`META_PAGE_ID ${preferred} is not in the list of Pages for this login.`);
  }
  console.log('\nPages available for this Facebook login:');
  pages.forEach((page, index) => console.log(`  ${index + 1}. ${page.name} (${page.id})`));
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const answer = (await rl.question(`Choose the vrtIQ Page [1-${pages.length}]: `)).trim();
      const choice = Number(answer);
      if (Number.isInteger(choice) && choice >= 1 && choice <= pages.length) return pages[choice - 1];
      console.log('Enter one of the numbers shown above.');
    }
  } finally {
    rl.close();
  }
}

function persist(values) {
  const preserved = {
    META_APP_ID: existing.META_APP_ID || APP_ID,
    META_APP_SECRET: existing.META_APP_SECRET || APP_SECRET,
    MARKETING_API_KEY: existing.MARKETING_API_KEY || process.env.MARKETING_API_KEY || '',
    GRAPH_API_VERSION: existing.GRAPH_API_VERSION || GRAPH_VERSION,
    ...values,
  };
  const lines = [
    `# Generated by npm run social:connect on ${new Date().toISOString()}`,
    '# Keep this file private. It is ignored by git. Never commit or paste its values.',
  ];
  for (const [key, value] of Object.entries(preserved)) {
    if (value === undefined || value === null || value === '') continue;
    lines.push(`${key}=${String(value).replace(/\r?\n/g, ' ')}`);
  }
  if (existsSync(envFile)) {
    try { chmodSync(envFile, 0o600); } catch { /* ignore on file systems without chmod */ }
  }
  writeFileSync(envFile, `${lines.join('\n')}\n`, { mode: 0o600 });
}

async function main() {
  console.log('vrtIQ social connect');
  console.log(`Redirect URI: ${REDIRECT_URI}`);
  console.log('Make sure this exact URI is listed in your Meta app under Facebook Login → Settings.\n');
  const loginUrl = buildLoginUrl();
  console.log('Open this URL and log in to Facebook:\n');
  console.log(loginUrl);
  console.log('\nWaiting for the login callback...');
  openBrowser(loginUrl);
  const code = await waitForCallback();
  console.log('Login received. Exchanging the code for a Page token...');

  const userToken = await exchangeCode(code);
  const accounts = await graphGet('me/accounts', {
    fields: 'id,name,access_token,instagram_business_account{id,username}',
    limit: 100,
    access_token: userToken,
  });
  const pages = (accounts?.data || []).filter((page) => page.id && page.access_token);
  if (pages.length === 0) {
    throw new Error('No Facebook Pages were returned. Make sure your Facebook account can manage the vrtIQ Page and granted pages_show_list.');
  }
  const page = await choosePage(pages);
  const ig = page.instagram_business_account || null;
  let igType = '';
  let igUsername = ig?.username || '';
  if (ig?.id) {
    try {
      const info = await graphGet(ig.id, { fields: 'username,account_type', access_token: page.access_token });
      igUsername = info.username || igUsername;
      igType = info.account_type || '';
    } catch { /* keep the values from /me/accounts */ }
  }

  persist({
    FACEBOOK_PAGE_ID: page.id,
    FACEBOOK_PAGE_NAME: page.name,
    FACEBOOK_PAGE_ACCESS_TOKEN: page.access_token,
    INSTAGRAM_USER_ID: ig?.id || '',
    INSTAGRAM_USERNAME: igUsername,
  });

  console.log('\nConnected.');
  console.log(`  Facebook Page: ${page.name} (${page.id})`);
  if (ig?.id) {
    console.log(`  Instagram: @${igUsername || 'linked account'} (${ig.id})${igType ? ` · ${igType}` : ''}`);
  } else {
    console.log('  Instagram: NOT LINKED to this Facebook Page yet.');
    console.log('  Link a professional Instagram account to the Page in Meta Business Suite, then run npm run social:connect again.');
  }
  if (igType && igType !== 'BUSINESS') {
    console.log(`  Note: Instagram reports account type ${igType}. Publishing automation may require a Business account.`);
  }
  console.log('\nSaved credentials to .env.social (gitignored).');
  console.log('Next steps:');
  console.log('  1. npm run social:dry     — preview today\'s post and captions');
  console.log('  2. npm run social:secrets — copy the posting secrets to GitHub Actions');
  console.log('  3. Run the "Daily social posts" workflow once by hand to confirm live posting.');
  if (!ig?.id) {
    console.log('\nFacebook is ready. Instagram will stay in dry-run mode until an account is linked and you reconnect.');
  }
}

main().catch((error) => {
  console.error(`\nConnect failed: ${error?.message || error}`);
  process.exit(1);
});

// Daily social poster for Alpental and Summit at Snoqualmie-West.
//
// Picks the post for the date from marketing/config.json, adds an optional
// live line from the vrtIQ board, and publishes the same concept to the
// Facebook Page and linked Instagram business account through the official
// Meta Graph API. Runs as a dry run when platform secrets are missing.
//
// Usage:
//   node scripts/social.mjs                 # post today (or dry run)
//   node scripts/social.mjs --dry-run       # print captions, publish nothing
//   node scripts/social.mjs --date 2026-12-20 --post both-snow
//   node scripts/social.mjs --plan --days 14
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from './social-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(root, '.env.social'));

const config = JSON.parse(readFileSync(path.join(root, 'marketing', 'config.json'), 'utf8'));
const DAY_MS = 24 * 60 * 60 * 1000;
const SITE_URL = String(process.env.PUBLIC_SITE_URL || config.siteUrl).replace(/\/+$/, '');
const GRAPH_VERSION = String(process.env.GRAPH_API_VERSION || config.graphApiVersion || 'v27.0');

function parseArgs(argv) {
  const options = {
    dryRun: String(process.env.DRY_RUN || '').toLowerCase() === 'true',
    date: process.env.SOCIAL_DATE || null,
    post: process.env.SOCIAL_POST || null,
    platform: 'both',
    plan: false,
    days: 14,
    noLive: String(process.env.MARKETING_SKIP_LIVE || '') === '1',
    force: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`${arg} needs a value.`);
      return argv[index];
    };
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--date') options.date = next();
    else if (arg === '--post') options.post = next();
    else if (arg === '--platform') options.platform = next();
    else if (arg === '--plan') options.plan = true;
    else if (arg === '--days') options.days = Number(next());
    else if (arg === '--no-live') options.noLive = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!['both', 'facebook', 'instagram'].includes(options.platform)) {
    throw new Error('--platform must be facebook, instagram, or both.');
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 90) {
    throw new Error('--days must be a whole number from 1 to 90.');
  }
  if (options.post && options.post !== 'auto' && !config.posts.some((post) => post.id === options.post)) {
    throw new Error(`Unknown post id: ${options.post}. Run with --plan to list post ids.`);
  }
  return options;
}

function printHelp() {
  console.log(`vrtIQ daily social poster

  node scripts/social.mjs [options]

  --dry-run             Print captions and write a draft outbox. Publish nothing.
  --date YYYY-MM-DD     Use this Pacific date instead of today.
  --post <id|auto>      Force one post from marketing/config.json.
  --platform <name>     facebook, instagram, or both (default: both).
  --plan --days N       Show the next N scheduled posts without publishing.
  --no-live             Skip the live board line in captions.
  --force               Post again even if today's outbox shows it was published,
                        and allow posts outside the configured ski season.
  --help                Show this help.

Environment:
  FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN, INSTAGRAM_USER_ID
  GRAPH_API_VERSION (default ${config.graphApiVersion}), MARKETING_API_KEY (optional)
  PUBLIC_SITE_URL (default ${config.siteUrl}), SOCIAL_STATE_DIR (default .social-outbox)
  DRY_RUN=true forces a dry run. Missing platform secrets also force a dry run.`);
}

function pacificToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const pick = (type) => parts.find((part) => part.type === type)?.value;
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) throw new Error('Date must be YYYY-MM-DD.');
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`Invalid date: ${value}`);
  }
  return date;
}

function addDays(dateString, days) {
  const date = parseDate(dateString);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dayIndex(dateString) {
  const start = parseDate(config.startDate || '2026-01-01').getTime();
  const current = parseDate(dateString).getTime();
  return Math.floor((current - start) / DAY_MS);
}

function postForDate(dateString, forcedPostId) {
  if (forcedPostId && forcedPostId !== 'auto') {
    return config.posts.find((post) => post.id === forcedPostId);
  }
  const count = config.posts.length;
  const index = ((dayIndex(dateString) % count) + count) % count;
  return config.posts[index];
}

function formatClock(iso) {
  const date = iso ? new Date(iso) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: config.timezone,
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(safeDate);
  } catch {
    return safeDate.toISOString().slice(11, 16) + ' UTC';
  }
}

function formatNumber(value, digits = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return digits > 0 ? String(Number(number.toFixed(digits))) : String(Math.round(number));
}

function resortName(resortId) {
  const resort = config.focus.resorts.find((item) => item.id === resortId);
  return resort?.name || resortId;
}

// Read the live board. Uses a super-admin-issued read API key when one is set
// (recommended for the workflow), or a short-lived first-party app session.
async function fetchLiveSummary() {
  const base = String(process.env.MARKETING_API_URL || config.liveApi.baseUrl).replace(/\/+$/, '');
  const timeoutMs = Number(process.env.MARKETING_API_TIMEOUT_MS) || config.liveApi.timeoutMs || 8000;
  const signal = AbortSignal.timeout(timeoutMs);
  const headers = { Accept: 'application/json' };
  if (process.env.MARKETING_API_KEY) {
    headers['X-API-Key'] = process.env.MARKETING_API_KEY;
  } else {
    const session = await fetch(`${base}/app/session`, {
      method: 'POST',
      headers: { Accept: 'application/json', Origin: SITE_URL },
      signal,
    });
    if (!session.ok) throw new Error(`App session returned ${session.status}.`);
    const data = await session.json();
    if (!data?.token) throw new Error('App session returned no token.');
    headers['X-Vrtiq-App-Token'] = data.token;
  }
  const response = await fetch(`${base}/widget/summary`, { headers, signal });
  if (!response.ok) throw new Error(`Live board returned ${response.status}.`);
  return response.json();
}

function describeResort(resort) {
  const open = Number(resort.open_lifts_count) || 0;
  const total = Number(resort.total_lifts_count) || 0;
  if (open <= 0) return `${resort.name}: no lifts reported open`;
  const parts = [`${resort.name}: ${open} of ${total} lifts open`];
  const average = formatNumber(resort.avg_wait_minutes, 0);
  if (average !== null) parts.push(`avg wait ${average} min`);
  const snow = formatNumber(resort.new_snow_24h_inches, 1);
  if (snow !== null) parts.push(`${snow} in new snow (24h)`);
  return parts.join(' · ');
}

async function buildLiveLine(post) {
  try {
    const summary = await fetchLiveSummary();
    const resorts = Array.isArray(summary?.resorts) ? summary.resorts : [];
    const wanted = post.resortId === 'both'
      ? config.focus.resorts.map((resort) => resort.id)
      : [post.resortId];
    const lines = [];
    for (const id of wanted) {
      const resort = resorts.find((item) => item.id === id);
      if (resort) lines.push(describeResort(resort));
    }
    const anyOpen = wanted.some((id) => {
      const resort = resorts.find((item) => item.id === id);
      return (Number(resort?.open_lifts_count) || 0) > 0;
    });
    if (lines.length === 0 || !anyOpen) {
      if (!anyOpen) console.warn('No lifts are reported open at the focus mountains; using the evergreen caption without a live line.');
      return '';
    }
    return `Live check (${formatClock(summary?.generated_at)}): ${lines.join(' | ')}. Check the board for the latest.`;
  } catch (error) {
    console.warn(`Live board unavailable; using evergreen caption. (${error?.message || error})`);
    return '';
  }
}

function appLink(platform, postId) {
  return `${SITE_URL}/app/?utm_source=${platform}&utm_medium=organic_social&utm_campaign=daily_${encodeURIComponent(postId)}`;
}

function buildCaption(post, platform, liveLine) {
  const tags = (platform === 'instagram' ? config.hashtags.instagram : config.hashtags.facebook).join(' ');
  const live = liveLine ? `\n\n${liveLine}` : '';
  const cta = platform === 'facebook'
    ? `\n\nSee the live board: ${appLink('facebook', post.id)}`
    : '\n\nLive board → vrtiq.com/app (link in bio)';
  return `${post.caption}${live}${cta}\n\n${tags}`;
}

function imageUrl(post) {
  return `${SITE_URL}/social/${post.image}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function graphRequest(endpoint, { method = 'GET', params = {}, accessToken }) {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${endpoint}`);
  const options = { method, headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000) };
  if (method === 'GET') {
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    url.searchParams.set('access_token', accessToken);
  } else {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) body.set(key, String(value));
    body.set('access_token', accessToken);
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    options.body = body.toString();
  }
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: { message: text || response.statusText } }; }
  if (!response.ok || data?.error) {
    const metaError = data?.error || {};
    throw new Error(`Meta API error${metaError.code ? ` ${metaError.code}` : ` ${response.status}`}: ${metaError.message || response.statusText}`);
  }
  return data;
}

async function publishToFacebook(post, caption) {
  const pageId = process.env.FACEBOOK_PAGE_ID;
  const accessToken = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  const result = await graphRequest(`${encodeURIComponent(pageId)}/photos`, {
    method: 'POST',
    accessToken,
    params: { url: imageUrl(post), caption },
  });
  return { id: result.id || null, post_id: result.post_id || null };
}

async function publishToInstagram(post, caption) {
  const igUserId = process.env.INSTAGRAM_USER_ID;
  const accessToken = process.env.INSTAGRAM_ACCESS_TOKEN || process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  const creation = await graphRequest(`${encodeURIComponent(igUserId)}/media`, {
    method: 'POST',
    accessToken,
    params: { image_url: imageUrl(post), caption },
  });
  if (!creation?.id) throw new Error('Instagram did not return a media container id.');

  let statusCode = null;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    await sleep(3000);
    const info = await graphRequest(encodeURIComponent(creation.id), {
      accessToken,
      params: { fields: 'status_code,status' },
    });
    statusCode = info.status_code;
    if (statusCode === 'FINISHED' || statusCode === 'PUBLISHED') break;
    if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
      throw new Error(`Instagram media container failed: ${info.status || statusCode}`);
    }
  }
  if (statusCode !== 'FINISHED' && statusCode !== 'PUBLISHED') {
    throw new Error(`Instagram media container was not ready in time (last status: ${statusCode || 'unknown'}).`);
  }

  const published = await graphRequest(`${encodeURIComponent(igUserId)}/media_publish`, {
    method: 'POST',
    accessToken,
    params: { creation_id: creation.id },
  });
  let permalink = null;
  try {
    const info = await graphRequest(encodeURIComponent(published.id), { accessToken, params: { fields: 'permalink' } });
    permalink = info.permalink || null;
  } catch { /* a missing permalink does not undo a published post */ }
  return { id: published.id || null, creation_id: creation.id, permalink };
}

function platformReady(platform) {
  if (platform === 'facebook') {
    return process.env.FACEBOOK_PAGE_ID && process.env.FACEBOOK_PAGE_ACCESS_TOKEN
      ? { ready: true }
      : { ready: false, reason: 'Missing FACEBOOK_PAGE_ID or FACEBOOK_PAGE_ACCESS_TOKEN.' };
  }
  return process.env.INSTAGRAM_USER_ID && (process.env.INSTAGRAM_ACCESS_TOKEN || process.env.FACEBOOK_PAGE_ACCESS_TOKEN)
    ? { ready: true }
    : { ready: false, reason: 'Missing INSTAGRAM_USER_ID or a Page access token.' };
}

async function runPlan(options) {
  const today = options.date || pacificToday();
  parseDate(today);
  console.log(`Schedule for ${config.focus.label} (${config.posts.length}-post cycle, dates in ${config.timezone}):\n`);
  for (let offset = 0; offset < options.days; offset += 1) {
    const date = addDays(today, offset);
    const post = postForDate(date, offset === 0 ? options.post : null);
    const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    console.log(`${date}  ${weekday}  ${post.id.padEnd(24)} ${post.resortId.padEnd(15)} social/${post.image}`);
  }
  console.log('\nForce a post with: npm run social:post -- --post <id> --date YYYY-MM-DD');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.plan) {
    await runPlan(options);
    return;
  }

  const date = options.date || pacificToday();
  parseDate(date);
  const post = postForDate(date, options.post);
  if (!post) throw new Error('No post matched this date.');
  const platforms = options.platform === 'both' ? ['facebook', 'instagram'] : [options.platform];

  const inSeason = (!config.season?.start || date >= config.season.start) && (!config.season?.end || date <= config.season.end);
  if (!inSeason && !options.force) {
    console.log(`Off-season (${date} is outside ${config.season.start} to ${config.season.end}). Skipping today's post. Use --force for a special post.`);
    return;
  }
  if (!inSeason) console.log(`Off-season override with --force for ${date}.`);

  const liveLine = options.noLive ? '' : await buildLiveLine(post);
  const captions = {
    facebook: buildCaption(post, 'facebook', liveLine),
    instagram: buildCaption(post, 'instagram', liveLine),
  };

  const stateDir = path.resolve(root, process.env.SOCIAL_STATE_DIR || '.social-outbox');
  mkdirSync(stateDir, { recursive: true });
  const outboxFile = path.join(stateDir, `${date}.json`);
  let outbox = {
    date,
    post_id: post.id,
    image_url: imageUrl(post),
    generated_at: new Date().toISOString(),
    results: {},
  };
  if (existsSync(outboxFile)) {
    try {
      const previous = JSON.parse(readFileSync(outboxFile, 'utf8'));
      if (previous.date === date) outbox.results = previous.results || {};
    } catch { /* start a fresh outbox if the old file is unreadable */ }
  }
  outbox.dry_run = options.dryRun;
  outbox.caption = captions;

  console.log(`${options.dryRun ? 'DRY RUN' : 'POST'} ${date} · ${post.id} · ${post.resortId} · social/${post.image}`);
  if (liveLine) console.log(`Live line: ${liveLine}`);
  if (options.dryRun) {
    for (const platform of platforms) {
      console.log(`\n--- ${platform.toUpperCase()} caption (${captions[platform].length} chars) ---\n${captions[platform]}`);
    }
  }

  let anyFailed = false;
  for (const platform of platforms) {
    const previous = outbox.results[platform];
    if (!options.force && previous?.status === 'published') {
      console.log(`${platform}: already published in ${path.relative(root, outboxFile)} (${previous.id || 'id logged'}). Skipping.`);
      continue;
    }
    const readiness = platformReady(platform);
    if (options.dryRun || !readiness.ready) {
      outbox.results[platform] = {
        status: 'dry-run',
        reason: options.dryRun ? 'DRY_RUN requested.' : readiness.reason,
        at: new Date().toISOString(),
      };
      console.log(`${platform}: dry run${options.dryRun ? '' : ` (${readiness.reason})`}. Nothing published.`);
      continue;
    }
    try {
      const result = platform === 'facebook'
        ? await publishToFacebook(post, captions.facebook)
        : await publishToInstagram(post, captions.instagram);
      outbox.results[platform] = { status: 'published', at: new Date().toISOString(), ...result };
      console.log(`${platform}: published${result.id ? ` (id ${result.id})` : ''}${result.permalink ? ` ${result.permalink}` : ''}`);
    } catch (error) {
      anyFailed = true;
      outbox.results[platform] = { status: 'failed', at: new Date().toISOString(), error: error?.message || String(error) };
      console.error(`${platform}: FAILED — ${error?.message || error}`);
    }
  }

  outbox.generated_at = new Date().toISOString();
  outbox.dry_run = Object.values(outbox.results).every((result) => result.status !== 'published');
  writeFileSync(outboxFile, `${JSON.stringify(outbox, null, 2)}\n`);
  console.log(`Outbox: ${path.relative(root, outboxFile)}`);
  if (anyFailed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});

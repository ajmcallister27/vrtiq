// Scheduled social publisher for Alpental and Summit at Snoqualmie-West.
//
// Posts are planned and edited in the admin page at /admin/social. This script
// runs on a schedule (GitHub Actions, every 15 minutes). It asks the backend
// for posts whose time has come, publishes them to the Facebook Page and the
// linked Instagram business account through the official Meta Graph API, then
// reports each result back so the post leaves the queue.
//
// Usage:
//   node scripts/social.mjs --due              # publish everything that is due
//   node scripts/social.mjs --due --dry-run    # print captions, publish nothing
//   node scripts/social.mjs --plan --days 14   # preview the template cycle
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from './social-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(root, '.env.social'));

const config = JSON.parse(readFileSync(path.join(root, 'marketing', 'config.json'), 'utf8'));
const DAY_MS = 24 * 60 * 60 * 1000;
const SITE_URL = String(process.env.PUBLIC_SITE_URL || config.siteUrl).replace(/\/+$/, '');
const GRAPH_VERSION = String(process.env.GRAPH_API_VERSION || config.graphApiVersion || '27.0').replace(/^v?/, 'v');
const API_BASE = String(process.env.MARKETING_API_URL || config.liveApi?.baseUrl || 'https://vrtiq.onrender.com/api/v1').replace(/\/+$/, '');
const API_KEY = String(process.env.MARKETING_API_KEY || '').trim();
const MAX_CAPTION_CHARS = 2200;

function parseArgs(argv) {
  const options = {
    dryRun: String(process.env.DRY_RUN || '').toLowerCase() === 'true',
    plan: false,
    due: false,
    days: 14,
    noLive: String(process.env.MARKETING_SKIP_LIVE || '') === '1',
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
    else if (arg === '--due') options.due = true;
    else if (arg === '--plan') options.plan = true;
    else if (arg === '--days') options.days = Number(next());
    else if (arg === '--no-live') options.noLive = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 90) {
    throw new Error('--days must be a whole number from 1 to 90.');
  }
  return options;
}

function printHelp() {
  console.log(`vrtIQ scheduled social publisher

  node scripts/social.mjs --due [--dry-run]
  node scripts/social.mjs --plan [--days N]

  --due         Publish scheduled posts from the admin page that are due now.
  --dry-run     Print captions and publish nothing. Results are not reported.
  --plan        Show the next N template-cycle dates from marketing/config.json.
  --no-live     Skip the live board line in captions.
  --help        Show this help.

Environment:
  MARKETING_API_KEY (required for --due; needs read + social scopes)
  FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN, INSTAGRAM_USER_ID
  GRAPH_API_VERSION, MARKETING_API_URL, MARKETING_SKIP_LIVE, DRY_RUN

Missing platform secrets make the run a dry run for that platform: nothing is
published and the post stays scheduled until the secrets are added.`);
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

function postForDate(dateString) {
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Backend scheduler calls
// ---------------------------------------------------------------------------

function requireApiKey() {
  if (!API_KEY) {
    throw new Error('MARKETING_API_KEY is missing. Create an API key with the read and social scopes in Admin → Admin accounts, then save it as the MARKETING_API_KEY secret (or in .env.social).');
  }
}

async function fetchDuePosts() {
  requireApiKey();
  const response = await fetch(`${API_BASE}/social/due`, {
    headers: { Accept: 'application/json', 'X-API-Key': API_KEY },
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text || response.statusText }; }
  if (!response.ok) {
    throw new Error(`The scheduler API returned ${response.status}: ${data?.error || response.statusText}`);
  }
  return Array.isArray(data?.posts) ? data.posts : [];
}

async function reportResults(postId, results) {
  const response = await fetch(`${API_BASE}/social/posts/${encodeURIComponent(postId)}/results`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-API-Key': API_KEY },
    body: JSON.stringify({ results }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Could not save publish results (${response.status}): ${text || response.statusText}`);
  }
}

// ---------------------------------------------------------------------------
// Live board line
// ---------------------------------------------------------------------------

async function fetchLiveSummary() {
  const response = await fetch(`${API_BASE}/widget/summary`, {
    headers: { Accept: 'application/json', 'X-API-Key': API_KEY },
    signal: AbortSignal.timeout(Number(process.env.MARKETING_API_TIMEOUT_MS) || config.liveApi?.timeoutMs || 8000),
  });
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
    const wanted = post.resort_id === 'both'
      ? config.focus.resorts.map((resort) => resort.id)
      : [post.resort_id];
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
      if (!anyOpen) console.warn('No lifts are reported open at the focus mountains; using the caption without a live line.');
      return '';
    }
    return `Live check (${formatClock(summary?.generated_at)}): ${lines.join(' | ')}. Check the board for the latest.`;
  } catch (error) {
    console.warn(`Live board unavailable; using the caption without a live line. (${error?.message || error})`);
    return '';
  }
}

function appLink(platform, postId) {
  return `${SITE_URL}/app/?utm_source=${platform}&utm_medium=organic_social&utm_campaign=${encodeURIComponent(`scheduled_${postId}`)}`;
}

function buildCaption(post, platform, liveLine) {
  const tags = (platform === 'instagram' ? config.hashtags.instagram : config.hashtags.facebook).join(' ');
  const live = post.add_live_line && liveLine ? `\n\n${liveLine}` : '';
  const cta = platform === 'facebook'
    ? `\n\nSee the live board: ${appLink('facebook', post.id)}`
    : '\n\nLive board → vrtiq.com/app (link in bio)';
  const suffix = `${live}${cta}\n\n${tags}`;
  let base = String(post.caption || '').trim();
  const room = MAX_CAPTION_CHARS - suffix.length;
  if (base.length > room) base = `${base.slice(0, Math.max(0, room - 1)).trimEnd()}…`;
  return `${base}${suffix}`;
}

// ---------------------------------------------------------------------------
// Meta Graph API
// ---------------------------------------------------------------------------

async function graphRequest(endpoint, { method = 'GET', params = {}, accessToken }) {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${endpoint}`);
  const options = { method, headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000) };
  if (method === 'GET') {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }
    url.searchParams.set('access_token', accessToken);
  } else {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      body.set(key, String(value));
    }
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

function imageUrl(post) {
  return post.image_url || `${SITE_URL}/social/${post.image}`;
}

async function publishFacebookReel(post, caption) {
  const pageId = process.env.FACEBOOK_PAGE_ID;
  const accessToken = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  const start = await graphRequest(`${encodeURIComponent(pageId)}/video_reels`, {
    method: 'POST',
    accessToken,
    params: { upload_phase: 'start' },
  });
  const videoId = start?.video_id;
  if (!videoId) throw new Error('Facebook did not return a reel upload session.');

  const videoResponse = await fetch(post.video_url, { signal: AbortSignal.timeout(180000) });
  if (!videoResponse.ok) throw new Error(`Could not download the rendered reel (${videoResponse.status}).`);
  const video = Buffer.from(await videoResponse.arrayBuffer());
  if (video.length === 0) throw new Error('The rendered reel file is empty.');

  const uploadUrl = `https://rupload.facebook.com/video-upload/${GRAPH_VERSION}/${encodeURIComponent(videoId)}`;
  const uploadResponse = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${accessToken}`,
      offset: '0',
      file_size: String(video.length),
      'Content-Type': 'application/octet-stream',
    },
    body: video,
    signal: AbortSignal.timeout(240000),
  });
  const uploadText = await uploadResponse.text();
  let uploadData = null;
  try { uploadData = uploadText ? JSON.parse(uploadText) : {}; } catch { uploadData = { error: { message: uploadText || uploadResponse.statusText } }; }
  if (!uploadResponse.ok || uploadData?.error || uploadData?.success === false) {
    throw new Error(`Facebook reel upload failed: ${uploadData?.error?.message || uploadText || uploadResponse.statusText}`);
  }

  // Wait until Meta confirms the bytes arrived before publishing.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (attempt > 0) await sleep(3000);
    let info = null;
    try {
      info = await graphRequest(encodeURIComponent(videoId), { accessToken, params: { fields: 'status' } });
    } catch { continue; }
    const status = info?.status || {};
    const processingError = status.processing_phase?.error?.message;
    if (processingError || status.video_status === 'error') {
      throw new Error(`Facebook could not process the reel: ${processingError || status.video_status}`);
    }
    const uploadStatus = String(status.uploading_phase?.status || '').toLowerCase();
    const videoStatus = String(status.video_status || '').toLowerCase();
    if (uploadStatus === 'complete' || uploadStatus === 'completed'
      || ['upload_complete', 'ready', 'processing'].includes(videoStatus)) break;
  }

  await graphRequest(`${encodeURIComponent(pageId)}/video_reels`, {
    method: 'POST',
    accessToken,
    params: {
      upload_phase: 'finish',
      video_id: videoId,
      video_state: 'PUBLISHED',
      description: caption,
      title: String(post.title || '').slice(0, 90) || undefined,
    },
  });
  return { id: String(videoId), permalink: `https://www.facebook.com/reel/${videoId}` };
}

async function publishFacebook(post, caption) {
  if (post.kind === 'reel') return publishFacebookReel(post, caption);
  const pageId = process.env.FACEBOOK_PAGE_ID;
  const accessToken = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  const result = await graphRequest(`${encodeURIComponent(pageId)}/photos`, {
    method: 'POST',
    accessToken,
    params: { url: imageUrl(post), caption },
  });
  return { id: result.post_id || result.id || null, post_id: result.post_id || null };
}

async function publishInstagram(post, caption) {
  const igUserId = process.env.INSTAGRAM_USER_ID;
  const accessToken = process.env.INSTAGRAM_ACCESS_TOKEN || process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  const isReel = post.kind === 'reel';
  const params = isReel
    ? {
        media_type: 'REELS',
        video_url: post.video_url,
        caption,
        share_to_feed: 'true',
        ...(post.cover_url ? { cover_url: post.cover_url } : {}),
      }
    : { image_url: imageUrl(post), caption };

  const creation = await graphRequest(`${encodeURIComponent(igUserId)}/media`, { method: 'POST', accessToken, params });
  if (!creation?.id) throw new Error('Instagram did not return a media container id.');

  const attempts = isReel ? 45 : 15;
  const waitMs = isReel ? 4000 : 3000;
  let statusCode = null;
  let lastStatus = '';
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await sleep(waitMs);
    const info = await graphRequest(encodeURIComponent(creation.id), {
      accessToken,
      params: { fields: 'status_code,status' },
    });
    statusCode = info.status_code;
    lastStatus = info.status || '';
    if (statusCode === 'FINISHED' || statusCode === 'PUBLISHED') break;
    if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
      throw new Error(`Instagram media container failed: ${lastStatus || statusCode}`);
    }
  }
  if (statusCode !== 'FINISHED' && statusCode !== 'PUBLISHED') {
    throw new Error(`Instagram media container was not ready in time (status: ${lastStatus || statusCode || 'unknown'}).`);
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

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function runPlan(options) {
  const today = pacificToday();
  console.log(`Template cycle for ${config.focus.label} (${config.posts.length} posts, not the admin schedule):\n`);
  for (let offset = 0; offset < options.days; offset += 1) {
    const date = addDays(today, offset);
    const post = postForDate(date);
    const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    console.log(`${date}  ${weekday}  ${post.id.padEnd(24)} ${String(post.resortId).padEnd(15)} social/${post.image}`);
  }
  console.log('\nScheduled posts are managed in the admin at /admin/social.');
}

async function runDue(options) {
  const due = await fetchDuePosts();
  if (due.length === 0) {
    console.log('No posts are due.');
    return;
  }
  console.log(`${due.length} post${due.length === 1 ? '' : 's'} due.`);

  let anyFailed = false;
  for (const post of due) {
    const platforms = ['facebook', 'instagram'].filter((platform) => post.platforms?.[platform] !== false);
    const liveLine = post.add_live_line && !options.noLive ? await buildLiveLine(post) : '';
    const captions = {
      facebook: buildCaption(post, 'facebook', liveLine),
      instagram: buildCaption(post, 'instagram', liveLine),
    };

    console.log(`\n${post.kind === 'reel' ? 'REEL' : 'IMAGE'} · ${post.title || post.id} · ${resortName(post.resort_id)} · ${post.id}`);
    if (liveLine) console.log(`Live line: ${liveLine}`);

    if (options.dryRun) {
      for (const platform of platforms) {
        console.log(`\n--- ${platform.toUpperCase()} caption (${captions[platform].length} chars) ---\n${captions[platform]}`);
      }
      console.log(`\n(dry run: ${post.kind === 'reel' ? post.video_url : imageUrl(post)})`);
      continue;
    }

    if (post.kind === 'reel' && !post.video_url) {
      anyFailed = true;
      console.error('Reel has no rendered video yet. Skipping; it stays in the queue.');
      continue;
    }
    if (post.kind !== 'reel' && !post.image_url && !post.image) {
      anyFailed = true;
      console.error('Image post has no image. Skipping; edit the post in the admin.');
      continue;
    }

    const results = {};
    for (const platform of platforms) {
      if (post.results?.[platform]?.status === 'published') {
        console.log(`${platform}: already published; skipping.`);
        continue;
      }
      const readiness = platformReady(platform);
      if (!readiness.ready) {
        console.warn(`${platform}: not posted yet (${readiness.reason}) The post stays scheduled until the secrets are added.`);
        continue;
      }
      try {
        const result = platform === 'facebook'
          ? await publishFacebook(post, captions.facebook)
          : await publishInstagram(post, captions.instagram);
        results[platform] = { status: 'published', ...result };
        console.log(`${platform}: published${result.id ? ` (id ${result.id})` : ''}${result.permalink ? ` ${result.permalink}` : ''}`);
      } catch (error) {
        anyFailed = true;
        results[platform] = { status: 'failed', error: error?.message || String(error) };
        console.error(`${platform}: FAILED — ${error?.message || error}`);
      }
    }

    if (Object.keys(results).length > 0) {
      try {
        await reportResults(post.id, results);
        console.log('Results saved to the admin schedule.');
      } catch (error) {
        console.error(error?.message || error);
        process.exitCode = 1;
      }
    } else {
      console.log('No platform was ready. Nothing changed; the post stays scheduled.');
    }
  }
  if (anyFailed) process.exitCode = 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.plan) {
    runPlan(options);
    return;
  }
  await runDue(options);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});
